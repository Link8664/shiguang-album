import CoreLocation
import ImageIO
import MapKit
import UIKit
import WebKit

private struct MobileHeatPoint {
    let coordinate: CLLocationCoordinate2D
    let count: Int
}

private struct MobileRoutePath {
    enum Kind: String {
        case road, local, transfer
    }

    struct Transport {
        let emoji: String
        let coordinate: CLLocationCoordinate2D
    }

    let kind: Kind
    let points: [CLLocationCoordinate2D]
    let transport: Transport?

    static func distances(_ points: [CLLocationCoordinate2D]) -> [Double] {
        var distances: [Double] = [0]
        for (from, to) in zip(points, points.dropFirst()) {
            let length = CLLocation(latitude: from.latitude, longitude: from.longitude)
                .distance(from: CLLocation(latitude: to.latitude, longitude: to.longitude))
            distances.append(distances[distances.count - 1] + length)
        }
        return distances
    }

    static func position(_ points: [CLLocationCoordinate2D], distances: [Double], progress: Double)
        -> (coordinate: CLLocationCoordinate2D, lower: Int) {
        let distance = progress * (distances.last ?? 0)
        let upper = distances.firstIndex(where: { $0 > distance }) ?? points.count - 1
        let lower = max(0, upper - 1)
        let length = distances[upper] - distances[lower]
        let part = length > 0 ? (distance - distances[lower]) / length : 0
        let from = points[lower], to = points[upper]
        let delta = (to.longitude - from.longitude + 540).truncatingRemainder(dividingBy: 360) - 180
        let longitude = (from.longitude + delta * part + 540).truncatingRemainder(dividingBy: 360) - 180
        return (CLLocationCoordinate2D(latitude: from.latitude + (to.latitude - from.latitude) * part,
                                        longitude: longitude), lower)
    }
}

/// Shared playback sends a horizontal ground width and contiguous city scene.
/// Remember a user's manual zoom as a ratio to that suggested width.
private struct MobileAdaptiveCamera {
    struct Request: Equatable {
        let scene: Int
        let meters: Double

        init?(command: [String: Any]) {
            guard let scene = command["cameraScene"] as? Int, scene >= 0,
                  let meters = (command["cameraSpanMeters"] as? NSNumber)?.doubleValue,
                  meters.isFinite, meters > 0 else { return nil }
            self.scene = scene
            self.meters = max(10, min(40_000_000, meters))
        }
    }

    private(set) var applied: Request?
    private(set) var multiplier = 1.0
    private var manuallyFramedScene: Int?

    func needsAdjustment(_ request: Request) -> Bool {
        guard let applied, applied.scene == request.scene else { return true }
        if manuallyFramedScene == request.scene { return false }
        let ratio = request.meters / applied.meters
        return ratio >= 1.25 || ratio <= 0.8
    }

    func width(for request: Request) -> Double { request.meters * multiplier }

    mutating func commit(_ request: Request) {
        if applied?.scene != request.scene { manuallyFramedScene = nil }
        applied = request
    }

    mutating func manualWidth(_ meters: Double, for request: Request) {
        guard meters.isFinite, meters > 0 else { return }
        multiplier = max(1.0 / 1_024, min(1_024, meters / request.meters))
        manuallyFramedScene = request.scene
        applied = request
    }
}

@MainActor
private final class MobileMapArt: UIView {
    weak var surface: MobileMapSurface?
    var heat: [MobileHeatPoint] = []
    var renderHeat = true
    var paths: [MobileRoutePath] = []
    var trailColor = UIColor(red: 0.73, green: 0.27, blue: 0.11, alpha: 1)
    var trailWidth: CGFloat = 4
    var glow = true

    override func draw(_ rect: CGRect) {
        guard let surface, let context = UIGraphicsGetCurrentContext() else { return }
        let colors = [UIColor(red: 0.87, green: 0.44, blue: 0.65, alpha: 0.82).cgColor,
                      UIColor(red: 0.92, green: 0.83, blue: 0.49, alpha: 0.72).cgColor,
                      UIColor(red: 0.34, green: 0.78, blue: 0.74, alpha: 0.48).cgColor,
                      UIColor(red: 0.52, green: 0.44, blue: 0.81, alpha: 0).cgColor]
        if renderHeat, let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray,
                                                 locations: [0, 0.34, 0.65, 1]) {
            for sample in heat {
                let center = surface.project(sample.coordinate)
                let weight = log(Double(max(1, sample.count)))
                let radius = CGFloat(12 + min(6, weight * 1.5))
                guard center.x.isFinite, center.y.isFinite, bounds.insetBy(dx: -radius, dy: -radius).contains(center) else { continue }
                context.drawRadialGradient(gradient, startCenter: center, startRadius: 0,
                                           endCenter: center, endRadius: radius, options: [])
            }
        }
        // Only split a projection at the wrapped edge of the world. A route
        // segment may legitimately extend many screen widths at street zoom.
        let span = surface.region.span.longitudeDelta
        let wrapGap = max(bounds.width / 2, bounds.width * CGFloat(180 / max(0.000001, span)))
        for route in paths {
            let path = UIBezierPath()
            var previous: CGPoint?
            for coordinate in route.points {
                let point = surface.project(coordinate)
                guard point.x.isFinite, point.y.isFinite else { previous = nil; continue }
                if let previous, abs(point.x - previous.x) <= wrapGap { path.addLine(to: point) }
                else { path.move(to: point) }
                previous = point
            }
            let width = trailWidth * (route.kind == .road ? 1 : 0.84)
            guard path.bounds.insetBy(dx: -width - 4, dy: -width - 4).intersects(bounds) else { continue }
            path.lineCapStyle = .round
            path.lineJoinStyle = .round
            if route.kind == .transfer {
                let dash = max(8, width * 1.75)
                path.setLineDash([dash, dash], count: 2, phase: 0)
            }
            if glow {
                trailColor.withAlphaComponent(0.21).setStroke()
                path.lineWidth = width + 4
                path.stroke()
            }
            trailColor.withAlphaComponent(route.kind == .local ? 0.82 : 0.96).setStroke()
            path.lineWidth = width
            path.stroke()
        }
        let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 18)]
        context.saveGState()
        context.setShadow(offset: CGSize(width: 0, height: 1), blur: 2, color: UIColor.black.withAlphaComponent(0.35).cgColor)
        for route in paths {
            guard let transport = route.transport else { continue }
            let center = surface.project(transport.coordinate)
            guard center.x.isFinite, center.y.isFinite, bounds.insetBy(dx: -15, dy: -15).contains(center) else { continue }
            let label = transport.emoji as NSString
            let size = label.size(withAttributes: attributes)
            label.draw(at: CGPoint(x: center.x - size.width / 2, y: center.y - size.height / 2), withAttributes: attributes)
        }
        context.restoreGState()
    }
}

/// Observes the lifetime of all fingers on the map without competing with the
/// SDK's pan, pinch or double-tap recognizers.
@MainActor
private final class MobileMapTouchTracker: UIGestureRecognizer {
    private var fingers: Set<UITouch> = []
    var onTouch: ((Bool) -> Void)?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        let first = fingers.isEmpty
        fingers.formUnion(touches)
        state = first ? .began : .changed
        if first { onTouch?(true) }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { state = .changed }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        fingers.subtract(touches)
        if fingers.isEmpty { state = .ended; onTouch?(false) }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        fingers.subtract(touches)
        if fingers.isEmpty { state = .cancelled; onTouch?(false) }
    }

    override func reset() {
        if !fingers.isEmpty { fingers.removeAll(); onTouch?(false) }
        super.reset()
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }
}

@MainActor
final class MobileNativeMap: NSObject, UIGestureRecognizerDelegate {
    private struct PhotoPoint {
        let id: String
        let coordinate: CLLocationCoordinate2D
        let sample: String?
    }

    private struct TrailMotion {
        let started: TimeInterval
        let duration: TimeInterval
        let path: MobileRoutePath
        let distances: [Double]
        let completedPaths: [MobileRoutePath]
        var showLine: Bool
        var roadFollow: Bool
    }

    private struct TrailFrame: Equatable {
        let route: Int
        let step: Int
        let seek: Int
    }

    private struct CameraMotion {
        let frame: TrailFrame
        let start: CLLocationCoordinate2D
        let midpoint: CLLocationCoordinate2D
        let target: CLLocationCoordinate2D
        let startScale: Double
        let targetScale: Double
        let wideScale: Double
        let started: TimeInterval
        let duration: TimeInterval
        let waitForMap: Bool
        let flyover: Bool
        let adaptive: MobileAdaptiveCamera.Request?
    }

    private struct CameraAdjustment {
        let request: MobileAdaptiveCamera.Request
        let scale: Double
        let initial: Bool
        let sceneChanged: Bool
    }

    private struct TilePreparation {
        let frame: TrailFrame
        var command: [String: Any]
        let origin: MobileMapViewport
        let returnViewport: MobileMapViewport?
        let adaptive: MobileAdaptiveCamera.Request?
        let plan: CameraMotion?
    }

    private struct RenderWait {
        let token: Int
        let frame: TrailFrame
        let expected: MobileMapViewport?
        let startedAt: TimeInterval
        let completion: (Bool) -> Void
        var slow = false
        var lastCameraRetry = 0.0
    }

    private let preferences: MobileMapPreferences
    private let catalog: MobilePhotoCatalog
    private let artwork: MobileArtwork
    private let haptics: MobileHaptics
    private weak var parent: UIView?
    private weak var web: WKWebView?
    private let emit: (String, Any) -> Void
    private var surface: MobileMapSurface?
    private var provider: MobileMapProvider?
    private let container = UIView()
    private let tileCover = UIImageView()
    private let art = MobileMapArt()
    private let bubble = UIButton(type: .custom)
    private let marker = UILabel()
    private let markerImage = UIImageView()
    private let readout = MobileMapText(frame: .zero)
    private let zoomIn = UIButton(type: .system)
    private let zoomOut = UIButton(type: .system)
    private let mapTap = UITapGestureRecognizer()
    private let touchTracker = MobileMapTouchTracker()
    private var instance = 0
    private var latest: [String: Int] = [:]
    private var visibilitySequence = 0
    private var focusScope = ""
    private var focusedPhoto: PhotoPoint?
    private var bubblePoint: PhotoPoint?
    private var bubbleSize: CGFloat = 56
    private var bubbleShape = "circle"
    private var privacyCover: [String: Any]?
    private var bubbleTask: Task<Void, Never>?
    private var loadTimeout: Task<Void, Never>?
    private var loaded = false
    private var lastLoadFailure: String?
    private let loadingMap = UILabel()
    private var lastViewport = Date.distantPast
    private var search: MKLocalSearch?
    private var searchRequest = 0
    private var route = 0
    private var routeTrip = 0
    private var routePoints: [CLLocationCoordinate2D] = []
    private var routeBreaks: Set<Int> = []
    private var routeEdges: [Int: MobileRoutePath] = [:]
    private var routeHasEdges = false
    private var lastTrailStep: Int?
    private var lastTrailSeek = 0
    private var trailMotion: TrailMotion?
    private var trailTimer: Timer?
    private var cameraMotion: CameraMotion?
    private var cameraTimer: Timer?
    private var tilePreparation: TilePreparation?
    private var renderWait: RenderWait?
    private var renderToken = 0
    private var renderAttempt = 0
    private var renderProbe: Task<Void, Never>?
    private var renderSlow: Task<Void, Never>?
    private var waitBudgetFrame: TrailFrame?
    private var waitBudgetSpent = 0.0
    private var lastWaitSkip: String?
    private var waitFrame: TrailFrame?
    private var adaptiveWaitFrame: TrailFrame?
    private var adaptiveCamera = MobileAdaptiveCamera()
    private var manualZoomStartScale: Double?
    private var finishViewport: MobileMapViewport?
    private var acknowledgedFrame: TrailFrame?
    private var currentTrailCommand: [String: Any]?
    private var markerPoint: CLLocationCoordinate2D?
    private var markerStyle = ""
    private var fingersDown = false
    private var userRegionChanging = false
    private var manualCommand = false
    private var pendingFollow: CLLocationCoordinate2D?
    private var manualFollowTask: Task<Void, Never>?
    private var simplifyLabels = false
    private var trailLight = "#bb461b"
    private var trailDark = "#ffac62"
    private var mapElements: [String: Bool] = [
        "cities": true, "roads": true, "poi": false, "transit": false, "parks": false, "soften": true,
    ]

    init(parent: UIView, web: WKWebView, preferences: MobileMapPreferences,
         catalog: MobilePhotoCatalog, artwork: MobileArtwork, haptics: MobileHaptics,
         emit: @escaping (String, Any) -> Void) {
        self.parent = parent
        self.web = web
        self.preferences = preferences
        self.catalog = catalog
        self.artwork = artwork
        self.haptics = haptics
        self.emit = emit
        super.init()
        container.clipsToBounds = true
        container.isHidden = true
        tileCover.isUserInteractionEnabled = false
        // The pixels are opaque but the SDK must keep rendering underneath.
        tileCover.isOpaque = false
        tileCover.clipsToBounds = true
        tileCover.contentMode = .scaleToFill
        art.backgroundColor = .clear
        art.isOpaque = false
        art.isUserInteractionEnabled = false
        art.contentMode = .redraw
        readout.isHidden = true
        for (button, icon, title) in [(zoomIn, "plus", "放大地图"), (zoomOut, "minus", "缩小地图")] {
            button.setImage(UIImage(systemName: icon), for: .normal)
            button.accessibilityLabel = title
            button.tintColor = .label
            button.backgroundColor = UIColor.systemBackground.withAlphaComponent(0.92)
            button.layer.cornerRadius = 17
            button.isHidden = true
        }
        zoomIn.addTarget(self, action: #selector(increaseZoom), for: .touchUpInside)
        zoomOut.addTarget(self, action: #selector(decreaseZoom), for: .touchUpInside)
        loadingMap.font = .preferredFont(forTextStyle: .caption1)
        loadingMap.textAlignment = .center
        loadingMap.textColor = .label
        loadingMap.backgroundColor = UIColor.systemBackground.withAlphaComponent(0.90)
        loadingMap.layer.cornerRadius = 10
        loadingMap.clipsToBounds = true
        loadingMap.isHidden = true
        bubble.backgroundColor = .secondarySystemBackground
        bubble.layer.borderColor = UIColor.white.cgColor
        bubble.layer.borderWidth = 2
        bubble.clipsToBounds = true
        bubble.imageView?.contentMode = .scaleAspectFill
        bubble.accessibilityLabel = "查看地图照片"
        bubble.addTarget(self, action: #selector(openBubble), for: .touchUpInside)
        bubble.isHidden = true
        marker.textAlignment = .center
        marker.font = .systemFont(ofSize: 24)
        marker.layer.cornerRadius = 15
        marker.clipsToBounds = true
        marker.isHidden = true
        markerImage.contentMode = .scaleAspectFill
        markerImage.clipsToBounds = true
        markerImage.isHidden = true
        mapTap.addTarget(self, action: #selector(tapMap(_:)))
        mapTap.cancelsTouchesInView = false
        mapTap.delegate = self
        container.addGestureRecognizer(mapTap)
        touchTracker.cancelsTouchesInView = false
        touchTracker.delaysTouchesBegan = false
        touchTracker.delaysTouchesEnded = false
        touchTracker.delegate = self
        touchTracker.onTouch = { [weak self] down in self?.mapTouch(down) }
        container.addGestureRecognizer(touchTracker)
        parent.addSubview(container)
    }

    func command(_ value: [String: Any]) {
        guard let type = value["type"] as? String, let incoming = value["instance"] as? Int,
              let sequence = value["sequence"] as? Int, incoming >= instance else { return }
        if incoming != instance {
            guard type == "show" else { return }
            reset()
            instance = incoming
            visibilitySequence = 0
        }
        if type == "show" || type == "hide" || type == "close" {
            guard sequence > visibilitySequence else { return }
            visibilitySequence = sequence
        }
        if let previous = latest[type], sequence <= previous { return }
        latest[type] = sequence

        switch type {
        case "show": show(value)
        case "hide":
            container.isHidden = true
            clearTilePreparation(restore: true, deliver: false)
            cancelRenderWait()
            stopCameraMotion(restore: true, acknowledge: false)
            stopTrailMotion(finish: true)
            pendingFollow = nil; finishViewport = nil
            readout.setMapVisible(false)
        case "close": reset()
        case "photos": updatePhotos(value)
        case "heat": updateHeat(value, sequence: sequence)
        case "device-position":
            performManualMove(followAfter: false) {
                if let coordinate = coordinate(value) { move(to: coordinate, zoom: 15, animated: false); emitViewport(user: true) }
            }
        case "place-target": showPlace(value)
        case "place-search": searchPlace(value)
        case "place-search-cancel": search?.cancel(); searchRequest = 0
        case "trail": updateTrail(value)
        case "map-style":
            if let raw = value["style"] as? String, let style = MobileMapStyle(rawValue: raw) { changeMapStyle(style) }
        case "map-elements":
            if let elements = value["elements"] as? [String: Any] {
                var updated = mapElements
                for (key, rawVal) in elements {
                    if let flag = rawVal as? Bool { updated[key] = flag }
                }
                mapElements = updated
                surface?.setMapElements(updated)
            }
        case "trail-style":
            simplifyLabels = value["simplifyLabels"] as? Bool == true
            trailLight = value["light"] as? String ?? trailLight
            trailDark = value["dark"] as? String ?? trailDark
            updateAppearance()
            art.trailWidth = CGFloat(max(2, min(7, (value["width"] as? NSNumber)?.doubleValue ?? 4)))
            art.glow = value["glow"] as? Bool ?? true
            art.setNeedsDisplay()
        case "bubble-style":
            bubbleShape = value["shape"] as? String ?? "circle"
            bubbleSize = ["small": 42, "medium": 56, "large": 74, "xlarge": 92, "scenic": 112][value["size"] as? String ?? "medium"] ?? 56
            layoutOverlays()
        case "trail-context": updateReadout(value["context"] as? [String: Any])
        default: break
        }
    }

    func providerChanged() { reset() }

    func updateAppearance() {
        let dark = parent?.traitCollection.userInterfaceStyle == .dark
        let style = preferences.mapStyle
        surface?.appearance(dark: dark, simplified: simplifyLabels, style: style)
        // Aerial imagery needs the high-contrast variant of the same selected
        // trail palette and readout typography. Keep all user layout settings.
        let hex = dark || style == .satellite ? trailDark : trailLight
        let rgb = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0xbb461b
        art.trailColor = UIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                                 blue: CGFloat(rgb & 255) / 255, alpha: 1)
        readout.overrideUserInterfaceStyle = style == .satellite ? .dark : .unspecified
        art.setNeedsDisplay()
        readout.setNeedsDisplay()
    }

    private func changeMapStyle(_ style: MobileMapStyle) {
        guard preferences.mapStyle != style else { return }
        preferences.mapStyle = style
        updateAppearance()
        preferences.log(style == .satellite ? "已切换卫星底图" : "已切换标准底图")
    }

    private func reset() {
        clearTilePreparation(restore: false, deliver: false)
        cancelRenderWait()
        stopCameraMotion(restore: false, acknowledge: false)
        stopTrailMotion(finish: false)
        haptics.cancelTrail()
        loadTimeout?.cancel()
        bubbleTask?.cancel()
        search?.cancel()
        surface?.tearDown()
        surface?.view.removeFromSuperview()
        surface = nil; provider = nil; art.surface = nil
        art.removeFromSuperview(); readout.removeFromSuperview(); bubble.removeFromSuperview()
        zoomIn.removeFromSuperview(); zoomOut.removeFromSuperview()
        marker.removeFromSuperview(); markerImage.removeFromSuperview(); clearMarker()
        container.isHidden = true
        loaded = false
        lastLoadFailure = nil
        loadingMap.removeFromSuperview()
        latest.removeAll()
        route = 0; routeTrip = 0; routeHasEdges = false
        routePoints.removeAll(); routeBreaks.removeAll(); routeEdges.removeAll()
        lastTrailStep = nil; lastTrailSeek = 0
        art.paths = []; art.heat = []; art.renderHeat = true; focusedPhoto = nil; bubblePoint = nil; focusScope = ""
        readout.setMapVisible(false)
        readout.update(nil); bubble.isHidden = true; privacyCover = nil
        fingersDown = false; userRegionChanging = false; manualCommand = false
        manualFollowTask?.cancel(); manualFollowTask = nil
        pendingFollow = nil; waitFrame = nil; finishViewport = nil; acknowledgedFrame = nil; currentTrailCommand = nil
        adaptiveCamera = MobileAdaptiveCamera(); adaptiveWaitFrame = nil; manualZoomStartScale = nil
        waitBudgetFrame = nil; waitBudgetSpent = 0; lastWaitSkip = nil
    }

    private func show(_ value: [String: Any]) {
        guard let parent, let web, preferences.selected != .offline else { return }
        if let raw = value["mapStyle"] as? String, let style = MobileMapStyle(rawValue: raw),
           let sequence = value["sequence"] as? Int, sequence > (latest["map-style"] ?? 0) {
            latest["map-style"] = sequence
            changeMapStyle(style)
        }
        let scale = web.window?.screen.scale ?? UIScreen.main.scale
        func field(_ name: String) -> CGFloat { CGFloat((value[name] as? NSNumber)?.doubleValue ?? 0) / scale }
        let frame = web.convert(CGRect(x: field("left"), y: field("top"), width: field("width"), height: field("height")), to: parent)
            .intersection(web.frame)
        guard !frame.isNull, frame.width >= 16, frame.height >= 16 else {
            container.isHidden = true
            clearTilePreparation(restore: true, deliver: false)
            cancelRenderWait()
            stopCameraMotion(restore: true, acknowledge: false)
            readout.setMapVisible(false)
            return
        }
        var interruptedCommand: [String: Any]?
        if container.bounds.size != frame.size {
            interruptedCommand = tilePreparation?.command ?? currentTrailCommand
            clearTilePreparation(restore: true, deliver: false)
            cancelRenderWait()
            stopCameraMotion(restore: true, acknowledge: false)
            finishViewport = nil
        }
        container.frame = frame
        let next = preferences.selected
        var announceReady = false
        if surface == nil || provider != next {
            surface?.tearDown()
            surface?.view.removeFromSuperview()
            switch next {
            case .apple: surface = AppleMapSurface()
            case .amap:
                #if SHIGUANG_AMAP
                surface = AMapSurface(key: preferences.key)
                #else
                surface = nil
                #endif
            case .google:
                surface = preferences.googleConfigured ? GoogleMapSurface(apiKey: preferences.googleKey) : nil
            case .offline: surface = nil
            }
            guard let surface else { failed("在线地图暂时不可用"); return }
            provider = next
            surface.setMapElements(mapElements)
            art.renderHeat = !surface.rendersHeatmapInternally
            updateAppearance()
            preferences.log("开始加载 \(next.rawValue) 原生底图")
            surface.view.frame = container.bounds
            surface.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            container.insertSubview(surface.view, at: 0)
            art.surface = surface
            container.addSubview(art); container.addSubview(readout); container.addSubview(bubble)
            container.addSubview(marker); container.addSubview(markerImage)
            container.addSubview(loadingMap)
            container.addSubview(zoomIn); container.addSubview(zoomOut)
            loadingMap.text = next == .apple ? "正在加载苹果地图…" : next == .google ? "正在加载谷歌地图…" : "正在加载高德地图…"
            loadingMap.isHidden = false
            if surface.rendersHeatmapInternally, !art.heat.isEmpty {
                surface.setHeatmap(art.heat.map { ($0.coordinate, $0.count) }, visible: route == 0)
            }
            surface.onChange = { [weak self] user in self?.changed(user: user) }
            surface.onInteraction = { [weak self] moving in self?.mapInteraction(moving) }
            surface.onLoaded = { [weak self] in
                guard let self else { return }
                if !self.loaded { self.preferences.log("原生底图加载完成") }
                self.loaded = true
                self.loadingMap.isHidden = true
                self.loadTimeout?.cancel()
            }
            surface.onFailure = { [weak self] reason in
                guard let self, !self.loaded else { return }
                if self.lastLoadFailure != reason { self.preferences.log(reason) }
                self.lastLoadFailure = reason
            }
            loaded = false
            lastLoadFailure = nil
            if let anchor = point(value["initialPoint"]) {
                move(to: anchor.coordinate, zoom: 12, animated: false)
            } else {
                surface.camera(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 35, longitude: 105),
                                                   span: MKCoordinateSpan(latitudeDelta: 60, longitudeDelta: 90)), animated: false)
            }
            loadTimeout?.cancel()
            loadTimeout = Task { [weak self] in
                try? await Task.sleep(for: .seconds(3))
                guard let self, !Task.isCancelled, !self.loaded else { return }
                self.emit("album-map-loading-slow", true)
                try? await Task.sleep(for: .seconds(19))
                guard !Task.isCancelled, !self.loaded else { return }
                if let surface = self.surface {
                    self.preferences.log("底图仍在等待，重新请求当前视野")
                    surface.camera(surface.region, animated: false)
                }
                try? await Task.sleep(for: .seconds(25))
                guard !Task.isCancelled, !self.loaded else { return }
                self.failed(self.lastLoadFailure ?? "在线地图加载超时")
            }
            announceReady = true
        }
        let oldPrivacy = privacyCover.map { NSDictionary(dictionary: $0) }
        privacyCover = value["privacyCover"] as? [String: Any]
        if oldPrivacy != privacyCover.map({ NSDictionary(dictionary: $0) }), let bubblePoint {
            updateBubble(bubblePoint)
            markerStyle = ""
        }
        container.isHidden = false
        readout.setMapVisible(true)
        layoutOverlays()
        art.setNeedsDisplay()
        if announceReady { emit("album-map-ready", true); emitViewport(user: false) }
        if let interruptedCommand { updateTrail(interruptedCommand) }
    }

    private func failed(_ reason: String) {
        preferences.log(reason)
        loadTimeout?.cancel()
        if provider == .apple, preferences.amapConfigured {
            preferences.log("尝试高德地图备用底图")
            preferences.fallback(to: .amap)
            reset()
            emit("album-map-config", true)
        } else {
            preferences.fallback(to: .offline)
            reset()
            emit("album-map-failed", reason + "，已切换离线地图")
        }
    }

    private func coordinate(_ value: [String: Any]) -> CLLocationCoordinate2D? {
        guard let latitude = (value["lat"] as? NSNumber)?.doubleValue,
              let longitude = (value["lng"] as? NSNumber)?.doubleValue else { return nil }
        return validCoordinate(latitude, longitude)
    }

    private func validCoordinate(_ lat: Double, _ lng: Double) -> CLLocationCoordinate2D? {
        let point = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        return lat.isFinite && lng.isFinite && CLLocationCoordinate2DIsValid(point) ? point : nil
    }

    private func point(_ value: Any?) -> PhotoPoint? {
        guard let item = value as? [String: Any], let id = item["id"] as? String,
              let coordinate = coordinate(item) else { return nil }
        return PhotoPoint(id: id, coordinate: coordinate, sample: item["sample"] as? String)
    }

    private func move(to coordinate: CLLocationCoordinate2D, zoom: Double? = nil, animated: Bool = true) {
        guard let surface else { return }
        if let zoom {
            let width = Double(max(1, container.bounds.width))
            let span = min(360, max(0.00004, 360 * width / (256 * pow(2, min(22, max(1, zoom))))))
            let heightRatio = Double(container.bounds.height) / width
            let region = MKCoordinateRegion(center: coordinate, span: MKCoordinateSpan(latitudeDelta: min(170, span * heightRatio),
                                                                                         longitudeDelta: span))
            surface.camera(region, animated: animated)
        } else { surface.center(coordinate, animated: animated) }
    }

    private func updatePhotos(_ value: [String: Any]) {
        let scope = value["scope"] as? String ?? ""
        let newScope = focusScope != scope
        focusScope = scope
        let item = point(value["anchor"])
        let previous = focusedPhoto?.id
        focusedPhoto = item
        if route == 0 { updateBubble(item) }
        guard route == 0, let item, let surface, value["hold"] as? Bool != true, newScope || previous != item.id else { return }
        if newScope || previous == nil { move(to: item.coordinate, zoom: 14) }
        else if !container.bounds.insetBy(dx: container.bounds.width * 0.20, dy: container.bounds.height * 0.20)
            .contains(surface.project(item.coordinate)) { move(to: item.coordinate) }
    }

    private func updateHeat(_ value: [String: Any], sequence: Int) {
        art.heat = (value["buckets"] as? [[Double]] ?? []).prefix(640).compactMap { values in
            guard values.count == 3, let coordinate = validCoordinate(values[0] / 100_000, values[1] / 100_000),
                  values[2].isFinite, values[2] >= 1, values[2] <= Double(Int32.max) else { return nil }
            return MobileHeatPoint(coordinate: coordinate, count: Int(values[2]))
        }
        if let surface, surface.rendersHeatmapInternally {
            surface.setHeatmap(art.heat.map { ($0.coordinate, $0.count) }, visible: route == 0)
        }
        art.setNeedsDisplay()
        emit("album-map-heat-ready", [sequence])
    }

    private func changed(user: Bool) {
        guard !container.isHidden else { return }
        art.setNeedsDisplay(); layoutOverlays()
        if user || Date().timeIntervalSince(lastViewport) > 0.15 { emitViewport(user: user) }
    }

    private func bounds() -> [Double]? {
        guard let region = surface?.region else { return nil }
        let longitude = region.span.longitudeDelta
        let half = longitude / 2
        let center = region.center
        let wrap = { (value: Double) in (value + 540).truncatingRemainder(dividingBy: 360) - 180 }
        return [longitude >= 360 ? -180 : wrap(center.longitude - half),
                max(-90, center.latitude - region.span.latitudeDelta / 2),
                longitude >= 360 ? 180 : wrap(center.longitude + half),
                min(90, center.latitude + region.span.latitudeDelta / 2)]
    }

    private func emitViewport(user: Bool) {
        guard let bounds = bounds(), bounds.allSatisfy({ $0.isFinite }) else { return }
        lastViewport = Date()
        emit("album-map-detail", bounds)
        emit("album-browse-viewport", bounds)
        if user { emit("album-map-viewport", bounds) }
    }

    @objc private func tapMap(_ gesture: UITapGestureRecognizer) {
        guard let surface else { return }
        let tap = gesture.location(in: container)
        if !bubble.isHidden && bubble.frame.contains(tap) { return }
        if (!zoomIn.isHidden && zoomIn.frame.contains(tap)) || (!zoomOut.isHidden && zoomOut.frame.contains(tap)) { return }
        if tap.y >= container.bounds.height - 28 { return }
        let candidates = art.heat.map { sample -> (MobileHeatPoint, CGFloat) in
            let position = surface.project(sample.coordinate)
            return (sample, hypot(position.x - tap.x, position.y - tap.y))
        }
        guard let nearest = candidates.min(by: { $0.1 < $1.1 }), nearest.1 <= 38 else { return }
        let coordinate = nearest.0.coordinate
        let radius = max(0.5, min(80, surface.region.span.latitudeDelta * 111 * 0.08))
        let zoom = log2(360 * Double(container.bounds.width) / (256 * max(0.00001, surface.region.span.longitudeDelta)))
        emit("album-map-select", [coordinate.latitude, coordinate.longitude, radius, min(20, max(13, zoom))])
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var view = touch.view
        while let current = view, current !== container {
            if current is UIControl { return false }
            view = current.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool { true }

    // Let the SDK recognize a double-tap zoom before treating a tap as a
    // request to open a heat bucket.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRequireFailureOf otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        guard gestureRecognizer === mapTap, let tap = otherGestureRecognizer as? UITapGestureRecognizer, let sdkView = surface?.view,
              let view = tap.view else { return false }
        return tap.numberOfTapsRequired > 1 && (view === sdkView || view.isDescendant(of: sdkView))
    }

    private func updateBubble(_ item: PhotoPoint?) {
        bubbleTask?.cancel()
        bubblePoint = item
        bubble.setImage(nil, for: .normal)
        bubble.setTitle(nil, for: .normal)
        bubble.isHidden = item == nil
        layoutOverlays()
        guard let item else { return }
        if let privacyCover {
            if privacyCover["imageRevision"] as? Int == artwork.revision(.cover),
               let (data, _) = artwork.bytes(.cover), let image = UIImage(data: data) {
                bubble.setImage(image, for: .normal)
            } else {
                bubble.setTitle(privacyCover["emoji"] as? String ?? "✨", for: .normal)
                bubble.titleLabel?.font = .systemFont(ofSize: 28)
            }
            return
        }
        bubbleTask = Task { [weak self] in
            guard let self else { return }
            let data: Data?
            if let sample = item.sample, sample.range(of: "^[a-z-]+$", options: .regularExpression) != nil,
               let directory = Bundle.main.resourceURL?.appendingPathComponent("MobileWeb/demo-photos") {
                data = try? Data(contentsOf: directory.appendingPathComponent(sample + ".webp"))
            } else { data = try? await self.catalog.image(id: item.id, edge: 256, thumbnail: true) }
            guard !Task.isCancelled, self.bubblePoint?.id == item.id, self.privacyCover == nil else { return }
            if let data, let image = UIImage(data: data) { self.bubble.setImage(image, for: .normal) }
            else { self.bubble.setImage(UIImage(systemName: "photo"), for: .normal) }
        }
    }

    private func layoutOverlays() {
        art.frame = container.bounds
        readout.frame = container.bounds
        loadingMap.frame = CGRect(x: max(8, (container.bounds.width - 180) / 2), y: 8,
                                  width: min(180, container.bounds.width - 16), height: 30)
        if let surface, let item = bubblePoint {
            let location = surface.project(route == 0 ? item.coordinate : markerPoint ?? item.coordinate)
            let width = bubbleSize
            let height = bubbleSize > 90 ? bubbleSize * 0.65 : bubbleSize
            bubble.frame = CGRect(x: location.x - width / 2, y: location.y - height - 5, width: width, height: height)
            bubble.layer.cornerRadius = bubbleShape == "circle" && width == height ? width / 2 : bubbleShape == "square" ? 4 : 12
            bubble.isHidden = !container.bounds.intersects(bubble.frame)
        }
        zoomIn.frame = CGRect(x: container.bounds.width - 50, y: max(10, container.bounds.midY - 46), width: 44, height: 44)
        zoomOut.frame = CGRect(x: container.bounds.width - 50, y: max(56, container.bounds.midY + 2), width: 44, height: 44)
        zoomIn.isHidden = route == 0 || container.bounds.height < 124
        zoomOut.isHidden = zoomIn.isHidden
        if let surface, let markerPoint {
            let location = surface.project(markerPoint)
            let box = CGRect(x: location.x - 15, y: location.y - 15, width: 30, height: 30)
            marker.frame = box
            markerImage.frame = box
            markerImage.layer.cornerRadius = 15
            let visible = container.bounds.intersects(box) && markerStyle != "hidden"
            marker.isHidden = !visible || markerImage.image != nil
            markerImage.isHidden = !visible || markerImage.image == nil
        }
    }

    @objc private func openBubble() {
        guard let item = bubblePoint else { return }
        emit("album-map-open-photo", item.id)
    }

    private func gestureActive(_ view: UIView) -> Bool {
        if view.gestureRecognizers?.contains(where: { $0.state == .began || $0.state == .changed }) == true { return true }
        return view.subviews.contains(where: gestureActive)
    }

    @objc private func increaseZoom() { changeZoom(by: 0.5) }
    @objc private func decreaseZoom() { changeZoom(by: 2) }

    private func changeZoom(by factor: Double) {
        guard let surface else { return }
        performManualMove(followAfter: true) {
            surface.zoom(by: factor, animated: false)
        }
    }

    private func showPlace(_ value: [String: Any]) {
        guard let target = value["place"] as? [String: Any], let coordinate = coordinate(target) else { return }
        performManualMove(followAfter: false) {
            move(to: coordinate, zoom: (target["zoom"] as? NSNumber)?.doubleValue ?? 12, animated: false)
        }
        if let request = value["request"] as? Int, let area = bounds() {
            emit("album-place-area", [Double(request)] + area + [coordinate.latitude, coordinate.longitude])
        }
    }

    private func searchPlace(_ value: [String: Any]) {
        guard let request = value["request"] as? Int, let keyword = value["keyword"] as? String, !keyword.isEmpty else { return }
        search?.cancel(); searchRequest = request
        let query = MKLocalSearch.Request()
        query.naturalLanguageQuery = keyword
        if let region = surface?.region { query.region = region }
        let operation = MKLocalSearch(request: query)
        search = operation
        operation.start { [weak self] result, _ in
            Task { @MainActor in
                guard let self, self.searchRequest == request else { return }
                let places: [[String: Any]] = (result?.mapItems ?? []).prefix(30).compactMap { item in
                    guard let name = item.name else { return nil }
                    let coordinate = item.placemark.coordinate
                    return ["name": name, "subtitle": item.placemark.title ?? "", "lat": coordinate.latitude,
                            "lng": coordinate.longitude, "zoom": 14, "coordinateSystem": "wgs84"]
                }
                self.emit("album-place-results", ["request": request, "places": places])
            }
        }
    }

    private func coordinates(_ raw: Any?) -> [CLLocationCoordinate2D] {
        (raw as? [[Double]] ?? []).compactMap { values in
            guard values.count >= 2 else { return nil }
            return validCoordinate(values[0], values[1])
        }
    }

    private func updateTrail(_ value: [String: Any], preparedTiles: Bool = false, preparedPlan: CameraMotion? = nil) {
        guard let next = value["route"] as? Int, next > 0 else {
            clearTilePreparation(restore: true, deliver: false)
            cancelRenderWait()
            stopCameraMotion(restore: true, acknowledge: false)
            stopTrailMotion(finish: false)
            route = 0; routeTrip = 0; routeHasEdges = false
            routePoints.removeAll(); routeBreaks.removeAll(); routeEdges.removeAll()
            lastTrailStep = nil; lastTrailSeek = 0
            waitFrame = nil; finishViewport = nil; acknowledgedFrame = nil; currentTrailCommand = nil; pendingFollow = nil
            adaptiveCamera = MobileAdaptiveCamera(); adaptiveWaitFrame = nil; manualZoomStartScale = nil
            waitBudgetFrame = nil; waitBudgetSpent = 0; lastWaitSkip = nil
            art.paths = []; art.setNeedsDisplay(); clearMarker(); updateBubble(focusedPhoto); return
        }
        if value["prepare"] as? Bool == true {
            guard let start = value["start"] as? Int, let total = value["total"] as? Int,
                  start >= 0, total > 0, total <= 100_000, start < total else { return }
            let incoming = coordinates(value["points"])
            guard let rawPoints = value["points"] as? [[Double]], incoming.count == rawPoints.count,
                  !incoming.isEmpty, incoming.count <= 512, start + incoming.count <= total else {
                emit("album-map-trail-sync", [next, next == route ? routePoints.count : 0]); return
            }
            let trip = value["tripId"] as? Int ?? next
            let newTrip = routeTrip != trip
            if next != route || newTrip || value["reset"] as? Bool == true {
                guard start == 0 else { emit("album-map-trail-sync", [next, 0]); return }
                clearTilePreparation(restore: true, deliver: false)
                cancelRenderWait()
                stopCameraMotion(restore: true, acknowledge: false)
                stopTrailMotion(finish: false)
                route = next; routeTrip = trip; routeHasEdges = false
                routePoints.removeAll(); routeBreaks.removeAll(); routeEdges.removeAll()
                lastTrailStep = nil; lastTrailSeek = 0
                waitFrame = nil; finishViewport = nil; acknowledgedFrame = nil; currentTrailCommand = nil; pendingFollow = nil
                adaptiveWaitFrame = nil
                waitBudgetFrame = nil; waitBudgetSpent = 0; lastWaitSkip = nil
                clearMarker()
                art.paths = []; art.setNeedsDisplay()
                // Road matching and transport edits publish a new route ID for
                // the same trip. Fit only the original trip's camera once.
                if newTrip {
                    adaptiveCamera = MobileAdaptiveCamera(); manualZoomStartScale = nil
                    if MobileAdaptiveCamera.Request(command: value) == nil { fitInitialTrail(value["extent"], first: incoming[0]) }
                }
            }
            guard start == routePoints.count else { emit("album-map-trail-sync", [next, routePoints.count]); return }
            routePoints.append(contentsOf: incoming)
            routeBreaks.formUnion(value["breaks"] as? [Int] ?? [])
            routeHasEdges = routeHasEdges || value["edges"] != nil
            for edge in value["edges"] as? [[String: Any]] ?? [] {
                guard let index = edge["index"] as? Int, index > 0, index >= start, index < routePoints.count,
                      let rawKind = edge["kind"] as? String, let kind = MobileRoutePath.Kind(rawValue: rawKind) else { continue }
                let points = coordinates(edge["points"])
                guard points.count >= 2, points.count <= 256 else { continue }
                var transport: MobileRoutePath.Transport?
                if kind == .transfer, let emoji = edge["emoji"] as? String, !emoji.isEmpty, emoji.utf16.count <= 24 {
                    let midpoint = MobileRoutePath.position(points, distances: MobileRoutePath.distances(points), progress: 0.5).coordinate
                    transport = MobileRoutePath.Transport(emoji: emoji, coordinate: midpoint)
                }
                routeEdges[index] = MobileRoutePath(kind: kind, points: points, transport: transport)
            }
            return
        }
        guard let step = value["step"] as? Int, next == route, step >= 0, step < routePoints.count else {
            emit("album-map-trail-sync", [next, routePoints.count]); return
        }
        let seek = value["seek"] as? Int ?? 0
        let duration = min(5000, max(0, value["duration"] as? Int ?? 0))
        let showLine = value["showLine"] as? Bool != false
        let roadFollow = value["roadFollow"] as? Bool == true && routeEdges[step]?.kind == .road
        let sameFrame = lastTrailStep == step && lastTrailSeek == seek
        let frame = TrailFrame(route: next, step: step, seek: seek)
        let target = routeEdges[step]?.points.last ?? routePoints[step]
        let jumped = lastTrailStep != nil && lastTrailSeek != seek
        let cinematicEnabled = value["cameraMotion"] as? Bool != false && duration > 0 && !jumped && !roadFollow
        let rawSpeed = (value["cameraSpeed"] as? NSNumber)?.doubleValue ?? 1
        let speed = rawSpeed.isFinite ? max(0.5, min(2, rawSpeed)) : 1
        let request = MobileAdaptiveCamera.Request(command: value)
        let priorRequest = currentTrailCommand.flatMap(MobileAdaptiveCamera.Request.init(command:))
        let densityChanged = priorRequest != request
        if request == nil {
            adaptiveCamera = MobileAdaptiveCamera(); adaptiveWaitFrame = nil; manualZoomStartScale = nil
        }
        let needsAdaptive = request.map(adaptiveCamera.needsAdjustment) == true
        let sameCity = request.map { adaptiveCamera.applied?.scene == $0.scene } == true
        // A manually zoomed city may have many nearby photos offscreen. Pan
        // inside it instead of pulling back and zooming in on every photo.
        let cinematic = cinematicEnabled && (!sameCity || needsAdaptive)
        if needsAdaptive && adaptiveWaitFrame != frame {
            adaptiveWaitFrame = frame
            if acknowledgedFrame == frame { acknowledgedFrame = nil }
        } else if adaptiveWaitFrame != frame { adaptiveWaitFrame = nil }
        let explicitWait = value["waitForMap"] as? Bool == true
        let selectedWait = explicitWait && significantTileChange(frame, target: target, sameCity: sameCity, roadFollow: roadFollow)
        let waitForMap = adaptiveWaitFrame == frame || selectedWait || (explicitWait && waitFrame == frame && acknowledgedFrame != frame)
        if !waitForMap && explicitWait && !sameFrame {
            let reason = roadFollow ? "道路跟随" : sameCity ? "同城移动" : "当前视野内移动"
            if lastWaitSkip != reason {
                preferences.log("回放第 \(step + 1) 帧：\(reason)，跳过底图等待")
                lastWaitSkip = reason
            }
        } else if waitForMap { lastWaitSkip = nil }
        currentTrailCommand = value

        if let pending = tilePreparation {
            if pending.frame == frame && waitForMap && !preparedTiles && pending.adaptive == request {
                tilePreparation?.command = value
                return
            }
            clearTilePreparation(restore: true, deliver: false)
        }
        if let pending = renderWait {
            if pending.frame == frame && waitForMap && !densityChanged { return }
            cancelRenderWait()
        }
        if let motion = cameraMotion, !sameFrame || !cinematic || motion.waitForMap != waitForMap
            || (densityChanged && (needsAdaptive || motion.adaptive != nil)) {
            stopCameraMotion(restore: true, acknowledge: false)
        }
        if !sameFrame || !waitForMap { finishViewport = nil }
        waitFrame = waitForMap ? frame : nil
        if !preparedTiles && waitForMap && cameraMotion == nil && (!sameFrame || acknowledgedFrame != frame),
           prepareTrailTiles(frame, target: target, command: value, cinematic: cinematic, roadFollow: roadFollow, request: request) { return }

        updateBubble(value["showPhoto"] as? Bool == false ? nil : point(value["anchor"]))
        updateMarker(value)

        let continued = sameFrame && duration > 0 && trailMotion != nil
        let consecutive = lastTrailStep == step - 1 && lastTrailSeek == seek
        if !continued { stopTrailMotion(finish: true) }
        let adjustment = cameraAdjustment(request, target: target)
        let motionPlan = cameraMotion == nil && cinematic && (!sameFrame || adjustment != nil)
            ? preparedPlan ?? cameraPlan(frame, target: target, speed: speed, waitForMap: waitForMap, adjustment: adjustment) : nil
        if cameraMotion == nil, motionPlan == nil, let adjustment, let surface {
            let center = roadFollow && consecutive && duration > 0 ? routePath(at: step)?.points.first ?? target : target
            let viewport = MobileMapViewport(center: center, scale: adjustment.scale, size: surface.view.bounds.size)
            if !surface.matches(viewport) { surface.camera(viewport) }
            adaptiveCamera.commit(adjustment.request)
            finishViewport = viewport
        }

        if continued {
            trailMotion?.showLine = showLine
            trailMotion?.roadFollow = roadFollow
            renderTrailMotion()
        } else {
            if consecutive, duration > 0, !container.isHidden, let path = routePath(at: step),
               startTrailMotion(path: path, duration: Double(duration) / 1000,
                                completedPaths: routePaths(through: step - 1),
                                showLine: showLine, roadFollow: roadFollow) {
            } else {
                markerPoint = target
                art.paths = showLine ? routePaths(through: step) : []
                art.setNeedsDisplay()
            }
        }
        lastTrailStep = step
        lastTrailSeek = seek
        layoutOverlays()
        if cameraMotion?.frame == frame { return }
        if roadFollow && trailMotion != nil {
            finishTrailFrame(frame)
            return
        }
        if let motionPlan { startCameraMotion(motionPlan); return }
        followTrail(target, animated: duration > 0 && !jumped && !waitForMap)
        finishTrailFrame(frame)
    }

    private func acknowledge(_ frame: TrailFrame) {
        guard frame.route == route, frame.step == lastTrailStep, frame.seek == lastTrailSeek else { return }
        acknowledgedFrame = frame
        if adaptiveWaitFrame == frame { adaptiveWaitFrame = nil }
        emit("album-map-trail-frame", [frame.route, frame.step, frame.seek])
    }

    private var currentFrame: TrailFrame? {
        lastTrailStep.map { TrailFrame(route: route, step: $0, seek: lastTrailSeek) }
    }

    private func finishTrailFrame(_ frame: TrailFrame) {
        guard currentFrame == frame, tilePreparation == nil, renderWait == nil, cameraMotion == nil else { return }
        // The shared player waits for a road's arrival when its basemap
        // option is checked. No viewport screenshot is needed on ordinary roads.
        if trailMotion?.roadFollow == true, currentTrailCommand?["waitForMap"] as? Bool == true { return }
        if waitFrame == frame, acknowledgedFrame != frame {
            guard trailMotion == nil else { return }
            guard cameraAvailable() else {
                preferences.log("回放第 \(frame.step + 1) 帧：手动视角或地图暂不可见，使用可用底图继续")
                acknowledge(frame)
                return
            }
            waitForRendered(frame, expected: finishViewport, limit: 1.2, phase: "最终视野") { [weak self] rendered in
                guard let self else { return }
                if self.adaptiveWaitFrame == frame,
                   let request = self.currentTrailCommand.flatMap(MobileAdaptiveCamera.Request.init(command:)),
                   let meters = self.surface?.horizontalMeters, meters.isFinite, meters > 0 {
                    self.preferences.log("自适应回放第 \(frame.step + 1) 帧，场景 \(request.scene + 1)，宽度 \(Int(meters.rounded())) 米，\(rendered ? "渲染完成" : "使用可用底图")后继续")
                }
                self.acknowledge(frame)
            }
        } else { acknowledge(frame) }
    }

    private var manualCameraActive: Bool { fingersDown || userRegionChanging || manualCommand }

    private func cameraAvailable() -> Bool {
        guard let surface, !container.isHidden, !manualCameraActive, !gestureActive(surface.view) else { return false }
        return true
    }

    private func significantTileChange(_ frame: TrailFrame, target: CLLocationCoordinate2D, sameCity: Bool, roadFollow: Bool) -> Bool {
        guard !roadFollow, !sameCity, cameraAvailable(), let surface else { return false }
        if lastTrailStep == nil && !surface.viewportIsRendered { return true }
        let point = surface.project(target)
        guard point.x.isFinite, point.y.isFinite else { return true }
        let area = container.bounds.insetBy(dx: -container.bounds.width * 0.1, dy: -container.bounds.height * 0.1)
        if !area.contains(point) { return true }
        return routeEdges[frame.step]?.kind == .transfer && cameraSpan(to: target, frame: frame) != nil
    }

    private func cameraSpan(to target: CLLocationCoordinate2D, frame: TrailFrame) -> Double? {
        guard cameraAvailable(), let surface else { return nil }
        let width = Double(container.bounds.width), height = Double(container.bounds.height)
        guard width > 0, height > 0 else { return nil }
        let point = surface.project(target)
        var span = max(abs(Double(point.x) - width / 2) / (width / 2), abs(Double(point.y) - height / 2) / (height / 2))
        if !span.isFinite {
            let region = surface.region
            let delta = abs((target.longitude - region.center.longitude + 540).truncatingRemainder(dividingBy: 360) - 180)
            span = max(delta * 2 / max(0.000001, region.span.longitudeDelta),
                       abs(target.latitude - region.center.latitude) * 2 / max(0.000001, region.span.latitudeDelta))
        }
        guard span.isFinite else { return nil }
        let edge = routeEdges[frame.step]
        let transfer = edge?.kind == .transfer && (edge?.points.first.map { distanceKm($0, target) >= 25 } ?? false)
        return span > 1 || (transfer && span >= 0.45) ? span : nil
    }

    private func cameraAdjustment(_ request: MobileAdaptiveCamera.Request?, target: CLLocationCoordinate2D) -> CameraAdjustment? {
        guard let request, adaptiveCamera.needsAdjustment(request), cameraAvailable(), let surface,
              let scale = surface.scale(forHorizontalMeters: adaptiveCamera.width(for: request), at: target) else { return nil }
        let prior = adaptiveCamera.applied
        return CameraAdjustment(request: request, scale: scale, initial: prior == nil,
                                sceneChanged: prior.map { $0.scene != request.scene } == true)
    }

    /// The GPU-backed SDK view must never be replicated with snapshotView.
    /// Freeze one independent bitmap, keeping the SDK itself in a single view.
    private func freezeBasemap(_ surface: MobileMapSurface) {
        tileCover.removeFromSuperview()
        let base = surface.frozenBasemap()
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = min(2, container.window?.screen.scale ?? UIScreen.main.scale)
        let size = container.bounds.size
        tileCover.image = UIGraphicsImageRenderer(size: size, format: format).image { rendering in
            let context = rendering.cgContext
            UIColor.secondarySystemBackground.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            if let base, base.size.width > 0, base.size.height > 0 {
                base.draw(in: CGRect(origin: .zero, size: size))
                // These are ordinary UIKit overlays. Render them once onto
                // the bitmap without including the native SDK or any cover.
                for overlay in [art, readout, bubble, marker, markerImage, zoomIn, zoomOut] as [UIView] where !overlay.isHidden {
                    context.saveGState()
                    context.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
                    overlay.layer.render(in: context)
                    context.restoreGState()
                }
            } else {
                let text = "正在准备地图…" as NSString
                let attributes: [NSAttributedString.Key: Any] = [
                    .font: UIFont.preferredFont(forTextStyle: .subheadline), .foregroundColor: UIColor.secondaryLabel
                ]
                let labelSize = text.size(withAttributes: attributes)
                text.draw(at: CGPoint(x: (size.width - labelSize.width) / 2, y: (size.height - labelSize.height) / 2),
                          withAttributes: attributes)
            }
        }
        tileCover.frame = container.bounds
        container.addSubview(tileCover)
    }

    private func removeFrozenBasemap() {
        tileCover.removeFromSuperview()
        tileCover.image = nil
    }

    /// Preload only a material destination change, using one independent
    /// raster while it loads. Intermediate GTA views stay in the animation;
    /// neither the origin nor the far midpoint demands a serial tile wait.
    private func prepareTrailTiles(_ frame: TrailFrame, target: CLLocationCoordinate2D,
                                   command: [String: Any], cinematic: Bool, roadFollow: Bool,
                                   request: MobileAdaptiveCamera.Request?) -> Bool {
        guard cameraAvailable(), let surface, container.bounds.width > 0, container.bounds.height > 0 else { return false }
        stopTrailMotion(finish: true)
        let origin = surface.viewport
        guard origin.scale.isFinite, origin.scale > 0 else { return false }
        let adjustment = cameraAdjustment(request, target: target)
        if let adjustment {
            let suggested = Int(adjustment.request.meters.rounded())
            let desired = Int(adaptiveCamera.width(for: adjustment.request).rounded())
            preferences.log("自适应回放第 \(frame.step + 1) 帧，场景 \(adjustment.request.scene + 1)，建议宽度 \(suggested) 米，目标宽度 \(desired) 米")
        }
        let rawSpeed = (command["cameraSpeed"] as? NSNumber)?.doubleValue ?? 1
        let speed = rawSpeed.isFinite ? max(0.5, min(2, rawSpeed)) : 1
        let plan = cinematic ? cameraPlan(frame, target: target, speed: speed, waitForMap: true, adjustment: adjustment) : nil
        let keepVisible = container.bounds.insetBy(dx: container.bounds.width * 0.18, dy: container.bounds.height * 0.18)
        let recenter = adjustment != nil || plan != nil || !keepVisible.contains(surface.project(target))
        if !recenter && surface.viewportIsRendered { return false }
        let destination = recenter ? MobileMapViewport(center: target, scale: adjustment?.scale ?? origin.scale, size: origin.size) : origin
        let returnViewport = plan != nil ? origin : roadFollow && recenter
            ? MobileMapViewport(center: origin.center, scale: destination.scale, size: origin.size) : nil
        tilePreparation = TilePreparation(frame: frame, command: command, origin: origin,
                                          returnViewport: returnViewport, adaptive: request, plan: plan)
        if recenter && !surface.matches(destination) {
            if surface.viewportIsRendered { freezeBasemap(surface) }
            surface.camera(destination)
        }
        waitForRendered(frame, expected: destination, limit: 2, phase: "目标视野") { [weak self] rendered in
            guard let self, let prepared = self.tilePreparation, prepared.frame == frame, let surface = self.surface else { return }
            if let adjustment, surface.horizontalMeters.isFinite, surface.horizontalMeters > 0 {
                self.preferences.log("场景 \(adjustment.request.scene + 1) 第 \(frame.step + 1) 帧目标底图\(rendered ? "完整" : "超时使用可用底图")，宽度 \(Int(surface.horizontalMeters.rounded())) 米")
            }
            if let viewport = prepared.returnViewport { surface.camera(viewport) }
            self.clearTilePreparation(restore: false, deliver: true)
        }
        return true
    }

    private func waitForRendered(_ frame: TrailFrame, expected: MobileMapViewport?, limit: TimeInterval,
                                 phase: String, completion: @escaping (Bool) -> Void) {
        cancelRenderWait()
        if let surface, cameraAvailable(), expected.map(surface.matches) != false, surface.viewportIsRendered {
            preferences.log("回放第 \(frame.step + 1) 帧\(phase)：复用已渲染底图")
            completion(true)
            return
        }
        if waitBudgetFrame != frame { waitBudgetFrame = frame; waitBudgetSpent = 0 }
        let allowance = min(limit, max(0, 3.2 - waitBudgetSpent))
        guard allowance >= 0.05 else {
            preferences.log("回放第 \(frame.step + 1) 帧\(phase)：达到等待上限，使用可用底图")
            completion(false)
            return
        }
        renderToken += 1
        let token = renderToken
        renderWait = RenderWait(token: token, frame: frame, expected: expected,
                                startedAt: ProcessInfo.processInfo.systemUptime, completion: completion)
        emit("album-map-trail-wait", [frame.route, frame.step, true, frame.seek, false] as [Any])
        renderSlow = Task { [weak self] in
            let slowAt = min(1.0, allowance)
            try? await Task.sleep(for: .seconds(slowAt))
            guard let self, !Task.isCancelled, self.renderWait?.token == token else { return }
            if slowAt < allowance {
                self.renderWait?.slow = true
                self.emit("album-map-trail-wait", [frame.route, frame.step, true, frame.seek, true] as [Any])
                try? await Task.sleep(for: .seconds(allowance - slowAt))
            }
            guard !Task.isCancelled, self.renderWait?.token == token else { return }
            let completed = self.renderWait
            self.preferences.log("回放第 \(frame.step + 1) 帧\(phase)：等待超时，使用已加载底图继续")
            self.cancelRenderWait()
            completed?.completion(false)
        }
        scheduleRenderProbe(token, delay: 0.08)
    }

    private func scheduleRenderProbe(_ token: Int, delay: TimeInterval) {
        renderProbe?.cancel()
        renderProbe = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, !Task.isCancelled, self.renderWait?.token == token else { return }
            self.probeRendered(token)
        }
    }

    private func probeRendered(_ token: Int) {
        guard let pending = renderWait, pending.token == token, let surface else { return }
        let retryDelay = pending.slow ? 1.0 : 0.25
        guard cameraAvailable() else { scheduleRenderProbe(token, delay: retryDelay); return }
        if let expected = pending.expected, !surface.matches(expected) {
            // Give the renderer a chance to settle before requesting the same
            // camera again. Reissuing a viewport every probe starves GPU tiles.
            let now = ProcessInfo.processInfo.systemUptime
            if pending.lastCameraRetry == 0 { renderWait?.lastCameraRetry = now }
            else if now - pending.lastCameraRetry >= 1.5 {
                renderWait?.lastCameraRetry = now
                surface.camera(expected)
            }
            scheduleRenderProbe(token, delay: retryDelay)
            return
        }
        // The SDK can return a stale screenshot completion after another
        // camera request. Match both the expected view and this attempt.
        renderAttempt += 1
        let attempt = renderAttempt
        let viewport = surface.viewport
        renderProbe = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, !Task.isCancelled, self.renderWait?.token == token, self.renderAttempt == attempt else { return }
            self.renderAttempt += 1
            self.scheduleRenderProbe(token, delay: retryDelay)
        }
        surface.confirmRendered { [weak self] ready in
            guard let self, self.renderWait?.token == token, self.renderAttempt == attempt else { return }
            self.renderProbe?.cancel()
            if ready, self.cameraAvailable(), self.surface?.matches(viewport) == true {
                let completed = self.renderWait
                self.preferences.log("已确认回放第 \(pending.frame.step + 1) 帧的当前底图完整渲染")
                self.cancelRenderWait()
                completed?.completion(true)
            } else { self.scheduleRenderProbe(token, delay: retryDelay) }
        }
    }

    private func cancelRenderWait() {
        guard let pending = renderWait else { return }
        renderWait = nil
        if waitBudgetFrame == pending.frame { waitBudgetSpent += max(0, ProcessInfo.processInfo.systemUptime - pending.startedAt) }
        renderToken += 1
        renderProbe?.cancel(); renderProbe = nil
        renderSlow?.cancel(); renderSlow = nil
        emit("album-map-trail-wait", [pending.frame.route, pending.frame.step, false, pending.frame.seek, false] as [Any])
    }

    private func clearTilePreparation(restore: Bool, deliver: Bool) {
        guard let preparation = tilePreparation else { removeFrozenBasemap(); return }
        tilePreparation = nil
        cancelRenderWait()
        if restore, let surface, !surface.matches(preparation.origin) { surface.camera(preparation.origin) }
        removeFrozenBasemap()
        if deliver { updateTrail(preparation.command, preparedTiles: true, preparedPlan: preparation.plan) }
    }

    private func mapTouch(_ down: Bool) {
        if fingersDown == down { return }
        fingersDown = down
        if down { interruptCameraForManualMove() }
        else { scheduleManualFollow() }
    }

    private func mapInteraction(_ moving: Bool) {
        if userRegionChanging == moving { return }
        userRegionChanging = moving
        if moving && !fingersDown { interruptCameraForManualMove() }
        if !moving { scheduleManualFollow() }
    }

    private func performManualMove(followAfter: Bool, _ move: () -> Void) {
        manualCommand = true
        interruptCameraForManualMove(trackZoom: followAfter)
        move()
        if !followAfter { pendingFollow = nil }
        manualCommand = false
        scheduleManualFollow()
    }

    private func interruptCameraForManualMove(trackZoom: Bool = true) {
        guard route > 0 else { return }
        manualFollowTask?.cancel(); manualFollowTask = nil
        finishViewport = nil
        if let command = currentTrailCommand, (command["duration"] as? Int ?? 0) > 0 { pendingFollow = markerPoint }
        let command = tilePreparation?.command
        clearTilePreparation(restore: true, deliver: false)
        cancelRenderWait()
        stopCameraMotion(restore: cameraMotion?.adaptive == nil, acknowledge: false)
        if trackZoom, manualZoomStartScale == nil, currentTrailCommand.flatMap(MobileAdaptiveCamera.Request.init(command:)) != nil {
            manualZoomStartScale = surface?.cameraScale
        } else if !trackZoom { manualZoomStartScale = nil }
        if let command { updateTrail(command, preparedTiles: true) }
        else if let frame = currentFrame { finishTrailFrame(frame) }
        scheduleManualFollow()
    }

    private func scheduleManualFollow() {
        // SDK region-finished callbacks can arrive in the touch-ended turn.
        // Recheck the gesture state on the next turn rather than waiting an
        // arbitrary number of seconds and losing several playback frames.
        manualFollowTask?.cancel()
        manualFollowTask = Task { [weak self] in
            await Task.yield()
            guard let self else { return }
            while !Task.isCancelled && !self.manualCameraActive && !self.container.isHidden && !self.cameraAvailable() {
                try? await Task.sleep(for: .milliseconds(40))
            }
            guard !Task.isCancelled, self.cameraAvailable() else { return }
            let command = self.currentTrailCommand
            let request = command.flatMap(MobileAdaptiveCamera.Request.init(command:))
            if let startScale = self.manualZoomStartScale, let request, let surface = self.surface,
               startScale.isFinite, startScale > 0, surface.cameraScale.isFinite, surface.cameraScale > 0,
               abs(log(surface.cameraScale / startScale)) > 0.015 {
                self.adaptiveCamera.manualWidth(surface.horizontalMeters, for: request)
            }
            self.manualZoomStartScale = nil
            if let command, let request, self.adaptiveCamera.needsAdjustment(request) {
                // A touch may have interrupted a new city's camera before its
                // destination. Resume the requested view when the gesture ends,
                // unless the user actually changed the zoom above.
                self.pendingFollow = nil
                self.updateTrail(command)
                return
            }
            if let pending = self.pendingFollow {
                let target = self.markerPoint ?? pending
                self.pendingFollow = nil
                if self.trailMotion?.roadFollow == true { self.followRoad(target) }
                else { self.followTrail(target, animated: self.waitFrame == nil) }
            }
            if let frame = self.currentFrame { self.finishTrailFrame(frame) }
        }
    }

    private func cameraPlan(_ frame: TrailFrame, target: CLLocationCoordinate2D, speed: Double, waitForMap: Bool,
                            adjustment: CameraAdjustment?) -> CameraMotion? {
        guard let surface, cameraAvailable(), adjustment?.initial != true else { return nil }
        let screenSpan = cameraSpan(to: target, frame: frame)
        guard screenSpan != nil || adjustment != nil else { return nil }
        let origin = surface.cameraCenter
        let scale = surface.cameraScale
        guard scale.isFinite, scale > 0 else { return nil }
        let targetScale = adjustment?.scale ?? scale
        let flyover = adjustment?.sceneChanged == true || (adjustment == nil && screenSpan != nil)
        if !flyover {
            return CameraMotion(frame: frame, start: origin, midpoint: origin, target: target,
                                startScale: scale, targetScale: targetScale, wideScale: max(scale, targetScale),
                                started: ProcessInfo.processInfo.systemUptime, duration: max(0.2, 0.45 / speed),
                                waitForMap: waitForMap, flyover: false, adaptive: adjustment?.request)
        }
        let viewport = screenSpan ?? 0.45
        let distance = distanceKm(origin, target)
        let distanceScore = min(1, max(0, log1p(distance) / log1p(5000)))
        let spanScore = min(1, max(0, (viewport - 1) / 3))
        let weight = max(distanceScore, spanScore)
        let easedWeight = weight * weight * (3 - 2 * weight)
        let duration = max(0.3, min(3.8, (0.5 + 1.4 * easedWeight) / speed))
        let spanDrop = viewport > 1 ? log2(viewport) + 0.6 : 1
        let zoomDrop = max(1.2 + 3.8 * easedWeight, spanDrop)
        let wide = min(surface.cameraScaleRange.upperBound, max(scale * pow(2, zoomDrop), targetScale * 1.6))
        return CameraMotion(frame: frame, start: origin, midpoint: mercatorInterpolate(origin, target, progress: 0.5),
                            target: target, startScale: scale, targetScale: targetScale, wideScale: wide,
                            started: ProcessInfo.processInfo.systemUptime, duration: duration, waitForMap: waitForMap,
                            flyover: true, adaptive: adjustment?.request)
    }

    private func startCameraMotion(_ plan: CameraMotion) {
        cameraMotion = plan
        if plan.flyover { preferences.log("开始跨地点镜头转场，\(Int(plan.duration * 1000)) 毫秒") }
        startCameraTimer()
    }

    private func startCameraTimer() {
        cameraTimer?.invalidate()
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self, self.cameraMotion != nil else { timer.invalidate(); return }
                self.renderCameraMotion()
            }
        }
        cameraTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func renderCameraMotion() {
        guard let motion = cameraMotion, let surface else { return }
        if !cameraAvailable() {
            if !container.isHidden { interruptCameraForManualMove() }
            else { stopCameraMotion(restore: true, acknowledge: false) }
            return
        }
        let progress = min(1, max(0, (ProcessInfo.processInfo.systemUptime - motion.started) / motion.duration))
        if progress >= 1 {
            cameraMotion = nil
            cameraTimer?.invalidate(); cameraTimer = nil
            let target = MobileMapViewport(center: motion.target, scale: motion.targetScale, size: surface.view.bounds.size)
            if motion.waitForMap { finishViewport = target }
            surface.camera(target)
            if let request = motion.adaptive {
                adaptiveCamera.commit(request)
                preferences.log("已按当前地点照片范围调整回放视角")
            } else if motion.flyover { preferences.log("跨地点镜头转场完成，恢复原缩放") }
            layoutOverlays()
            finishTrailFrame(motion.frame)
            return
        }
        if !motion.flyover {
            let eased = progress * progress * (3 - 2 * progress)
            let scale = exp(log(motion.startScale) + (log(motion.targetScale) - log(motion.startScale)) * eased)
            surface.camera(center: mercatorInterpolate(motion.start, motion.target, progress: eased), scale: scale, animated: false)
            art.setNeedsDisplay(); layoutOverlays()
            return
        }
        let pullingOut = progress < 0.45
        let part = pullingOut ? progress / 0.45 : (progress - 0.45) / 0.55
        let eased = part * part * (3 - 2 * part)
        let from = pullingOut ? motion.start : motion.midpoint
        let to = pullingOut ? motion.midpoint : motion.target
        let fromScale = pullingOut ? motion.startScale : motion.wideScale
        let toScale = pullingOut ? motion.wideScale : motion.targetScale
        let scale = exp(log(fromScale) + (log(toScale) - log(fromScale)) * eased)
        surface.camera(center: mercatorInterpolate(from, to, progress: eased), scale: scale, animated: false)
        art.setNeedsDisplay()
        layoutOverlays()
    }

    private func stopCameraMotion(restore: Bool, acknowledge complete: Bool) {
        cameraTimer?.invalidate(); cameraTimer = nil
        guard let motion = cameraMotion else { return }
        cameraMotion = nil
        if restore, let surface {
            surface.camera(center: surface.cameraCenter, scale: motion.startScale, animated: false)
        }
        if complete { finishTrailFrame(motion.frame) }
    }

    private func distanceKm(_ from: CLLocationCoordinate2D, _ to: CLLocationCoordinate2D) -> Double {
        CLLocation(latitude: from.latitude, longitude: from.longitude)
            .distance(from: CLLocation(latitude: to.latitude, longitude: to.longitude)) / 1000
    }

    private func mercatorInterpolate(_ from: CLLocationCoordinate2D, _ to: CLLocationCoordinate2D,
                                     progress: Double) -> CLLocationCoordinate2D {
        func mercatorY(_ latitude: Double) -> Double {
            let limited = max(-85.05112878, min(85.05112878, latitude))
            let sine = sin(limited * .pi / 180)
            return 0.5 - log((1 + sine) / (1 - sine)) / (4 * .pi)
        }
        let y = mercatorY(from.latitude) + (mercatorY(to.latitude) - mercatorY(from.latitude)) * progress
        let latitude = atan(sinh(.pi * (1 - 2 * y))) * 180 / .pi
        let gap = (to.longitude - from.longitude + 540).truncatingRemainder(dividingBy: 360) - 180
        let longitude = (from.longitude + gap * progress + 540).truncatingRemainder(dividingBy: 360) - 180
        return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    private func fitInitialTrail(_ raw: Any?, first: CLLocationCoordinate2D) {
        guard cameraAvailable(), let surface, let extent = raw as? [String: Any],
              let south = extent["south"] as? Double, let north = extent["north"] as? Double,
              let west = extent["west"] as? Double, let east = extent["east"] as? Double,
              let from = validCoordinate(south, west), let to = validCoordinate(north, east), south <= north else { return }
        let width = east >= west ? east - west : east + 360 - west
        if width == 0 && north == south {
            move(to: first, zoom: 14, animated: false)
            return
        }
        let latitude = mercatorInterpolate(from, to, progress: 0.5).latitude
        let longitude = (west + width / 2 + 540).truncatingRemainder(dividingBy: 360) - 180
        let latSpan = min(170, max(0.002, (north - south) * 1.6))
        let lngSpan = min(360, max(0.002, width * 1.6))
        surface.camera(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: latitude, longitude: longitude),
                                          span: MKCoordinateSpan(latitudeDelta: latSpan, longitudeDelta: lngSpan)), animated: false)
    }

    private func routePath(at step: Int) -> MobileRoutePath? {
        guard step > 0, step < routePoints.count else { return nil }
        if let edge = routeEdges[step] { return edge }
        if routeHasEdges || routeBreaks.contains(step) { return nil }
        return MobileRoutePath(kind: .road, points: [routePoints[step - 1], routePoints[step]], transport: nil)
    }

    private func routePaths(through step: Int) -> [MobileRoutePath] {
        guard step > 0 else { return [] }
        return (1...step).compactMap(routePath(at:))
    }

    private func followTrail(_ target: CLLocationCoordinate2D, animated: Bool) {
        guard let surface, !container.isHidden else { return }
        guard cameraAvailable() else { pendingFollow = target; return }
        let keepVisible = container.bounds.insetBy(dx: container.bounds.width * 0.18, dy: container.bounds.height * 0.18)
        if !keepVisible.contains(surface.project(target)) {
            if waitFrame != nil {
                finishViewport = MobileMapViewport(center: target, scale: surface.cameraScale, size: surface.view.bounds.size)
            }
            move(to: target, animated: animated)
        }
    }

    private func followRoad(_ target: CLLocationCoordinate2D) {
        guard cameraAvailable(), let surface else { pendingFollow = target; return }
        // The road camera tracks the moving icon at the user's current zoom.
        if waitFrame != nil { finishViewport = MobileMapViewport(center: target, scale: surface.cameraScale, size: surface.view.bounds.size) }
        surface.center(target, animated: false)
    }

    private func startTrailMotion(path: MobileRoutePath, duration: TimeInterval,
                                  completedPaths: [MobileRoutePath], showLine: Bool, roadFollow: Bool) -> Bool {
        let distances = MobileRoutePath.distances(path.points)
        guard let total = distances.last, total.isFinite, total > 0.1 else { return false }
        trailMotion = TrailMotion(started: ProcessInfo.processInfo.systemUptime, duration: duration, path: path,
                                  distances: distances, completedPaths: completedPaths, showLine: showLine, roadFollow: roadFollow)
        haptics.playTrailMove(distanceMeters: total, durationMs: Int((duration * 1000).rounded()), kind: path.kind.rawValue)
        startTrailTimer()
        renderTrailMotion()
        return true
    }

    private func startTrailTimer() {
        trailTimer?.invalidate()
        let timer = Timer(timeInterval: 1 / 30, repeats: true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self, self.trailMotion != nil else { timer.invalidate(); return }
                self.renderTrailMotion()
            }
        }
        trailTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func renderTrailMotion() {
        guard let motion = trailMotion else { return }
        let progress = max(0, min(1, (ProcessInfo.processInfo.systemUptime - motion.started) / motion.duration))
        if progress >= 1 {
            stopTrailMotion(finish: true)
            if let frame = currentFrame { finishTrailFrame(frame) }
            return
        }
        // Follow geodesic length instead of the index of a point. BRouter
        // supplies irregularly spaced geometry, especially at intersections.
        let (position, lower) = MobileRoutePath.position(motion.path.points, distances: motion.distances, progress: progress)
        let prefix = MobileRoutePath(kind: motion.path.kind, points: Array(motion.path.points[...lower]) + [position],
                                     transport: progress >= 0.5 ? motion.path.transport : nil)
        markerPoint = position
        art.paths = motion.showLine ? motion.completedPaths + [prefix] : []
        if motion.roadFollow { followRoad(position) }
        art.setNeedsDisplay(); layoutOverlays()
    }

    private func stopTrailMotion(finish: Bool) {
        trailTimer?.invalidate()
        trailTimer = nil
        let motion = trailMotion
        trailMotion = nil
        if !finish { haptics.cancelTrail() }
        guard finish, let motion, let endpoint = motion.path.points.last else { return }
        markerPoint = endpoint
        art.paths = motion.showLine ? motion.completedPaths + [motion.path] : []
        if motion.roadFollow { followRoad(endpoint) }
        art.setNeedsDisplay(); layoutOverlays()
    }

    private func clearMarker() {
        markerPoint = nil
        markerStyle = ""
        marker.isHidden = true
        markerImage.isHidden = true
        markerImage.image = nil
    }

    private func updateMarker(_ value: [String: Any]) {
        let style: String
        if value["hidden"] as? Bool == true { style = "hidden" }
        else if value["avatar"] as? Bool == true {
            style = privacyCover == nil ? "avatar:\(artwork.revision(.avatar))" : "cover:\(artwork.revision(.cover)):\(privacyCover?["emoji"] ?? "")"
        } else if value["animatedBaby"] as? Bool == true { style = "baby" }
        else { style = value["emoji"] as? String ?? "dot" }
        guard style != markerStyle else { return }
        markerStyle = style
        markerImage.image = nil
        marker.text = nil
        marker.backgroundColor = .clear
        if style == "hidden" { return }
        if style.hasPrefix("avatar:"), let (data, _) = artwork.bytes(.avatar) {
            markerImage.image = animatedImage(data)
        } else if style.hasPrefix("cover:") {
            if privacyCover?["imageRevision"] as? Int == artwork.revision(.cover),
               let (data, _) = artwork.bytes(.cover) { markerImage.image = UIImage(data: data) }
            else { marker.text = privacyCover?["emoji"] as? String ?? "✨" }
        } else if style == "baby", let url = Bundle.main.url(forResource: "trail-baby", withExtension: "gif", subdirectory: "MobileWeb"),
                  let data = try? Data(contentsOf: url) {
            markerImage.image = animatedImage(data)
        } else if style != "dot" && !style.isEmpty { marker.text = style }
        if marker.text == nil && markerImage.image == nil {
            marker.text = "●"
            marker.textColor = .systemIndigo
            marker.backgroundColor = .white
        }
    }

    private func animatedImage(_ data: Data) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 1 else {
            return UIImage(data: data)
        }
        let settings: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                         kCGImageSourceThumbnailMaxPixelSize: 96]
        let frames = (0..<min(300, CGImageSourceGetCount(source))).compactMap { index in
            CGImageSourceCreateThumbnailAtIndex(source, index, settings as CFDictionary).map { UIImage(cgImage: $0) }
        }
        return UIImage.animatedImage(with: frames, duration: Double(frames.count) * 0.10)
    }

    private func updateReadout(_ context: [String: Any]?) {
        readout.update(context)
        layoutOverlays()
    }
}
