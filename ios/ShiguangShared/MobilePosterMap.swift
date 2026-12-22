import CoreLocation
import MapKit
import UIKit
import WebKit
#if SHIGUANG_AMAP
import AMapFoundationKit
import MAMapKit
#endif

/// Serves one short-lived native map capture to the bundled poster editor.
/// Images retain the original SDK attribution band and are released on read.
@MainActor
final class MobilePosterMap {
    enum Failure: Error { case invalid, stale, unavailable }

    private struct Request {
        let generation: Int
        let id: Int
        let width: Int
        let height: Int
        let center: CLLocationCoordinate2D
        let pixelsPerDegree: Double
        let cityNames: Bool
        let simplifyLabels: Bool
        let mapStyle: String
        let timeoutMs: Int
        let points: [CLLocationCoordinate2D]
        var size: CGSize { CGSize(width: width, height: height) }

        init(_ value: [String: Any]) throws {
            guard let generation = value["generation"] as? Int, let id = value["id"] as? Int,
                  generation > 0, generation <= 9_007_199_254_740_991,
                  id > 0, id <= 9_007_199_254_740_991,
                  let width = value["width"] as? Int, let height = value["height"] as? Int,
                  (1...1440).contains(width), (1...1440).contains(height), width * height <= 1_800_000,
                  let lat = value["lat"] as? Double, let lng = value["lng"] as? Double,
                  lat.isFinite, abs(lat) <= 85.05112878, lng.isFinite, (-180..<180).contains(lng),
                  let scale = value["pixelsPerDegree"] as? Double, scale.isFinite, scale > 0,
                  scale <= 9_007_199_254_740_991,
                  let points = value["points"] as? [[Double]], points.count <= 1200,
                  points.allSatisfy({ $0.count == 2 && $0[0].isFinite && abs($0[0]) <= 90 &&
                      $0[1].isFinite && (-180..<180).contains($0[1]) }) else { throw Failure.invalid }
            self.generation = generation
            self.id = id
            self.width = width
            self.height = height
            center = CLLocationCoordinate2D(latitude: lat, longitude: lng)
            pixelsPerDegree = scale
            cityNames = value["cityNames"] as? Bool ?? true
            simplifyLabels = value["simplifyLabels"] as? Bool ?? false
            if let style = value["mapStyle"], !(style is String) { throw Failure.invalid }
            mapStyle = value["mapStyle"] as? String ?? "standard"
            guard mapStyle == "standard" || mapStyle == "satellite" else { throw Failure.invalid }
            timeoutMs = min(46_000, max(1000, value["timeoutMs"] as? Int ?? 46_000))
            self.points = points.map { CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) }
        }
    }

    private struct Result {
        let metadata: [String: Any]
        let jpeg: Data
    }

    private let preferences: MobileMapPreferences
    weak var host: UIView?
    private var sessionPath = ""
    private var generation = 0
    private var requestID = 0
    private var generationCancelled = false
    private var token = 0
    private var result: Result?
    private var failure: Failure?
    private var pending = false
    private var startedAt: TimeInterval = 0
    private var snapshotter: MKMapSnapshotter?
    private var googleCapture: GooglePosterWebSession?
    private var timeout: Task<Void, Never>?
    #if SHIGUANG_AMAP
    private var amap: MAMapView?
    #endif

    init(preferences: MobileMapPreferences) { self.preferences = preferences }

    func start(_ value: [String: Any], sessionPath: String) throws -> [String: Any] {
        let request = try Request(value)
        if self.sessionPath != sessionPath {
            reset()
            self.sessionPath = sessionPath
        }
        guard request.generation >= generation else { throw Failure.stale }
        if request.generation == generation {
            guard !generationCancelled, request.id > requestID else { throw Failure.stale }
        }
        guard preferences.selected != .offline else { throw Failure.unavailable }
        stop()
        generation = request.generation
        requestID = request.id
        generationCancelled = false
        pending = true
        startedAt = ProcessInfo.processInfo.systemUptime
        let active = token

        timeout = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(request.timeoutMs))
            guard !Task.isCancelled, let self, self.current(active) else { return }
            self.fail(.unavailable, token: active, reason: "超时")
        }
        switch preferences.selected {
        case .apple: captureApple(request, token: active)
        case .amap:
            #if SHIGUANG_AMAP
            captureAMap(request, token: active)
            #else
            fail(.unavailable, token: active)
            #endif
        case .google: captureGoogle(request, token: active)
        case .offline: fail(.unavailable, token: active)
        }
        if let failure { throw failure }
        return ["pending": true]
    }

    func status(generation: Int, id: Int, sessionPath: String) throws -> [String: Any] {
        try requireCurrent(generation: generation, id: id, sessionPath: sessionPath)
        if pending { return ["pending": true] }
        if let result { return result.metadata }
        throw failure ?? Failure.stale
    }

    func image(generation: Int, id: Int, sessionPath: String) throws -> Data {
        try requireCurrent(generation: generation, id: id, sessionPath: sessionPath)
        guard let result else { throw failure ?? Failure.stale }
        self.result = nil
        return result.jpeg
    }

    func cancel(generation: Int, id: Int?, sessionPath: String) {
        guard sessionPath == self.sessionPath, generation == self.generation, id == nil || id == requestID else { return }
        stop()
        if id == nil { generationCancelled = true }
    }

    func reset() {
        stop()
        sessionPath = ""
        generation = 0
        requestID = 0
        generationCancelled = false
    }

    private func requireCurrent(generation: Int, id: Int, sessionPath: String) throws {
        guard sessionPath == self.sessionPath, generation == self.generation,
              id == requestID, !generationCancelled else { throw Failure.stale }
    }

    private func current(_ active: Int) -> Bool { token == active && pending }

    private func stop() {
        token += 1
        pending = false
        result = nil
        failure = nil
        releaseCapture()
    }

    private func releaseCapture() {
        timeout?.cancel()
        timeout = nil
        snapshotter?.cancel()
        snapshotter = nil
        googleCapture?.close()
        googleCapture = nil
        #if SHIGUANG_AMAP
        amap?.removeFromSuperview()
        amap = nil
        #endif
    }

    private func fail(_ error: Failure, token active: Int, reason: String? = nil) {
        guard current(active) else { return }
        pending = false
        failure = error
        releaseCapture()
        let elapsed = Int((ProcessInfo.processInfo.systemUptime - startedAt) * 1000)
        preferences.log("原生海报地图截图未完成（\(elapsed)毫秒）" + (reason.map { " · \($0)" } ?? ""))
    }

    private func captureApple(_ request: Request, token active: Int) {
        let world = MKMapSize.world.width
        let center = MKMapPoint(request.center)
        let ratio = Double(request.height) / Double(request.width)
        let width = min(world, world / ratio, max(32, Double(request.width) * world / (360 * request.pixelsPerDegree)))
        let height = width * ratio
        let y = min(world - height, max(0, center.y - height / 2))
        let rect = MKMapRect(x: center.x - width / 2, y: y, width: width, height: height)
        let adjusted = MKMapPoint(x: center.x, y: y + height / 2).coordinate
        let options = MKMapSnapshotter.Options()
        options.mapRect = rect
        options.size = request.size
        options.traitCollection = UITraitCollection(traitsFrom: [
            UITraitCollection(userInterfaceStyle: host?.traitCollection.userInterfaceStyle ?? UITraitCollection.current.userInterfaceStyle),
            UITraitCollection(displayScale: 1),
        ])
        if request.mapStyle == "satellite" {
            if #available(iOS 17.0, *) { options.preferredConfiguration = MKImageryMapConfiguration(elevationStyle: .flat) }
            else { options.mapType = .satellite }
        } else if #available(iOS 17.0, *) {
            let configuration = MKStandardMapConfiguration(elevationStyle: .flat,
                emphasisStyle: request.simplifyLabels || !request.cityNames ? .muted : .default)
            if request.simplifyLabels || !request.cityNames { configuration.pointOfInterestFilter = .excludingAll }
            options.preferredConfiguration = configuration
        } else if request.simplifyLabels || !request.cityNames {
            options.pointOfInterestFilter = .excludingAll
        }
        let capture = MKMapSnapshotter(options: options)
        snapshotter = capture
        capture.start { [weak self] snapshot, error in
            Task { @MainActor in
                guard let self, self.current(active) else { return }
                guard let snapshot, snapshot.image.size.width > 0, snapshot.image.size.height > 0 else {
                    let failure = error as NSError?
                    self.fail(.unavailable, token: active,
                              reason: failure.map { "Apple \($0.domain) \($0.code)" } ?? "Apple 返回空地图")
                    return
                }
                let project = { (coordinate: CLLocationCoordinate2D) in
                    let point = snapshot.point(for: coordinate)
                    return CGPoint(x: point.x * Double(request.width) / snapshot.image.size.width,
                                   y: point.y * Double(request.height) / snapshot.image.size.height)
                }
                self.complete(request, image: snapshot.image, center: adjusted, fallbackScale: world / width * Double(request.width) / 360,
                              project: project, approval: "Apple 地图", attributionHeight: 44, token: active)
            }
        }
    }

    #if SHIGUANG_AMAP
    private func captureAMap(_ request: Request, token active: Int) {
        guard preferences.amapConfigured, let host, host.window != nil else {
            fail(.unavailable, token: active)
            return
        }
        MAMapView.updatePrivacyShow(.didShow, privacyInfo: .didContain)
        MAMapView.updatePrivacyAgree(.didAgree)
        AMapServices.shared().enableHTTPS = true
        AMapServices.shared().apiKey = preferences.key
        let density = max(1, host.window?.screen.scale ?? 1)
        let map = MAMapView(frame: CGRect(origin: .zero,
            size: CGSize(width: Double(request.width) / density, height: Double(request.height) / density)))
        map.isUserInteractionEnabled = false
        map.isRotateEnabled = false
        map.isRotateCameraEnabled = false
        map.showsCompass = false
        map.showsScale = false
        map.isShowsLabels = request.cityNames
        if request.mapStyle == "satellite" { map.mapType = .satellite }
        else if host.traitCollection.userInterfaceStyle == .dark { map.mapType = .standardNight }
        amap = map
        host.insertSubview(map, at: 0)
        let world = MAMapSizeWorld.width
        let center = MAMapPointForCoordinate(AMapCoordinateConvert(request.center, .GPS))
        let ratio = Double(request.height) / Double(request.width)
        let width = min(world, world / ratio, max(32, Double(request.width) * world / (360 * request.pixelsPerDegree)))
        let height = width * ratio
        map.setVisibleMapRect(MAMapRectMake(center.x - width / 2, min(world - height, max(0, center.y - height / 2)),
                                            width, height), animated: false)
        map.takeSnapshot(in: map.bounds, timeoutInterval: min(42, Double(request.timeoutMs) / 1000), completionBlock: { [weak self, weak map] image, state in
            Task { @MainActor in
                guard let self, self.current(active), let map else { return }
                guard state == 1, let image else { self.fail(.unavailable, token: active); return }
                guard request.mapStyle != "satellite" || map.mapType == .satellite else {
                    self.fail(.unavailable, token: active, reason: "卫星地图不可用")
                    return
                }
                let project = { (coordinate: CLLocationCoordinate2D) in
                    let point = map.convert(AMapCoordinateConvert(coordinate, .GPS), toPointTo: map)
                    return CGPoint(x: point.x * Double(request.width) / map.bounds.width,
                                   y: point.y * Double(request.height) / map.bounds.height)
                }
                let projectedCenter = map.centerCoordinate
                var original = projectedCenter
                for _ in 0..<3 {
                    let projected = AMapCoordinateConvert(original, .GPS)
                    original.latitude += projectedCenter.latitude - projected.latitude
                    original.longitude += projectedCenter.longitude - projected.longitude
                }
                let footer = Int(ceil(map.logoSize.height * Double(request.height) / map.bounds.height)) + 16
                self.complete(request, image: image, center: original,
                              fallbackScale: world / width * Double(request.width) / 360, project: project,
                              approval: map.mapContentApprovalNumber() ?? "高德地图", attributionHeight: footer, token: active)
            }
        })
    }
    #endif

    private func complete(_ request: Request, image: UIImage, center: CLLocationCoordinate2D, fallbackScale: Double,
                          project: (CLLocationCoordinate2D) -> CGPoint, approval: String, attributionHeight: Int,
                          token active: Int) {
        guard current(active) else { return }
        guard CLLocationCoordinate2DIsValid(center), image.size.width > 0, image.size.height > 0 else {
            fail(.unavailable, token: active, reason: "地图尺寸无效")
            return
        }
        let span = min(0.1, max(1e-6, 12 / max(1, fallbackScale)))
        let lng = center.longitude + span > 180 ? center.longitude - span : center.longitude + span
        let centerPixel = project(center)
        let nearbyPixel = project(CLLocationCoordinate2D(latitude: center.latitude, longitude: lng))
        let measured = abs(Double(nearbyPixel.x - centerPixel.x) / (lng - center.longitude))
        let scale = measured.isFinite && measured > 0 && measured < fallbackScale * 10 && measured > fallbackScale / 10
            ? measured : fallbackScale
        guard scale.isFinite, scale > 0 else { fail(.unavailable, token: active); return }
        let worldPixels = 360 * scale
        var points: [[Double]] = []
        for coordinate in request.points {
            let safe = CLLocationCoordinate2D(latitude: max(-85.05112878, min(85.05112878, coordinate.latitude)),
                                               longitude: coordinate.longitude)
            let pixel = project(safe)
            var x = Double(pixel.x)
            if worldPixels.isFinite && worldPixels > 0 {
                x -= ((x - Double(request.width) / 2) / worldPixels).rounded() * worldPixels
            }
            guard x.isFinite, pixel.y.isFinite else { fail(.unavailable, token: active); return }
            points.append([min(1e9, max(-1e9, x)), min(1e9, max(-1e9, Double(pixel.y)))])
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: request.size, format: format)
        let jpeg = renderer.jpegData(withCompressionQuality: 0.94) { _ in
            image.draw(in: CGRect(origin: .zero, size: request.size))
        }
        let logoHeight = min(request.height, min(max(1, request.height / 4), max(1, attributionHeight)))
        let metadata: [String: Any] = [
            "id": request.id,
            "image": sessionPath + "poster-map-image/\(request.generation)/\(request.id)",
            "width": request.width, "height": request.height, "points": points,
            "approval": approval, "logo": [request.width, logoHeight],
            "center": [center.latitude, center.longitude], "scale": scale, "mapStyle": request.mapStyle,
        ]
        result = Result(metadata: metadata, jpeg: jpeg)
        pending = false
        releaseCapture()
        preferences.log("原生海报地图截图完成（\(Int((ProcessInfo.processInfo.systemUptime - startedAt) * 1000))毫秒）")
    }

    private func captureGoogle(_ request: Request, token active: Int) {
        guard let host, preferences.googleConfigured, let html = MobileGoogleCoord.bundledHostHTML() else {
            fail(.unavailable, token: active, reason: "谷歌地图未就绪")
            return
        }
        let scale = max(1, host.window?.screen.scale ?? UIScreen.main.scale)
        let viewSize = CGSize(width: CGFloat(request.width) / scale, height: CGFloat(request.height) / scale)
        let satellite = request.mapStyle == "satellite"
        let centerGoogle = MobileGoogleCoord.toGoogle(request.center, satellite: satellite)
        let zoom = max(2.0, min(20.0, log2(360.0 * request.pixelsPerDegree / (256.0 * Double(scale)))))
        let dark = host.traitCollection.userInterfaceStyle == .dark
        let cfg: [String: Any] = [
            "apiKey": preferences.googleKey,
            "lat": centerGoogle.latitude,
            "lng": centerGoogle.longitude,
            "zoom": zoom,
            "dark": dark,
            "satellite": satellite,
            "simplifyLabels": request.simplifyLabels,
            "cityNames": request.cityNames,
            "posterMode": true,
        ]
        let session = GooglePosterWebSession(
            host: host, size: viewSize, html: html, config: cfg,
            onReady: { [weak self] lat, lng, actualZoom, web in
                guard let self, self.current(active) else { return }
                let snapConfig = WKSnapshotConfiguration()
                snapConfig.rect = CGRect(origin: .zero, size: viewSize)
                snapConfig.snapshotWidth = NSNumber(value: request.width)
                web.takeSnapshot(with: snapConfig) { [weak self] image, _ in
                    Task { @MainActor in
                        guard let self, self.current(active) else { return }
                        guard let image else { self.fail(.unavailable, token: active, reason: "谷歌截图为空"); return }
                        let actualCenterGoogle = CLLocationCoordinate2D(latitude: lat, longitude: lng)
                        let actualWgs = MobileGoogleCoord.fromGoogle(actualCenterGoogle, satellite: satellite)
                        let project: (CLLocationCoordinate2D) -> CGPoint = { coord in
                            let pt = MobileGoogleCoord.project(coord, centerGoogle: actualCenterGoogle,
                                                               zoom: actualZoom, size: viewSize, satellite: satellite)
                            return CGPoint(x: pt.x * CGFloat(request.width) / max(1, viewSize.width),
                                           y: pt.y * CGFloat(request.height) / max(1, viewSize.height))
                        }
                        let fallbackScale = MobileGoogleCoord.worldPoints(zoom: actualZoom) * Double(scale) / 360.0
                        self.complete(request, image: image, center: actualWgs, fallbackScale: fallbackScale,
                                      project: project, approval: "Google Maps", attributionHeight: Int(ceil(28 * scale)),
                                      token: active)
                    }
                }
            },
            onFail: { [weak self] reason in
                self?.fail(.unavailable, token: active, reason: reason)
            })
        googleCapture = session
    }
}

@MainActor
private final class GooglePosterWebSession: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let web: WKWebView
    private let config: [String: Any]
    private var onReady: ((Double, Double, Double, WKWebView) -> Void)?
    private var onFail: ((String) -> Void)?
    private var closed = false

    init(host: UIView, size: CGSize, html: String, config: [String: Any],
         onReady: @escaping (Double, Double, Double, WKWebView) -> Void,
         onFail: @escaping (String) -> Void) {
        self.config = config
        self.onReady = onReady
        self.onFail = onFail
        let wkConfig = WKWebViewConfiguration()
        wkConfig.websiteDataStore = .default()
        wkConfig.userContentController.addUserScript(WKUserScript(
            source: MobileGoogleCoord.bridgeShimScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: CGRect(origin: .zero, size: size), configuration: wkConfig)
        super.init()
        wkConfig.userContentController.add(self, name: "ShiguangGoogleMap")
        web.navigationDelegate = self
        web.alpha = 0.01
        web.isUserInteractionEnabled = false
        host.insertSubview(web, at: 0)
        web.loadHTMLString(html, baseURL: MobileGoogleCoord.hostBaseURL)
    }

    func close() {
        guard !closed else { return }
        closed = true
        onReady = nil
        onFail = nil
        web.configuration.userContentController.removeScriptMessageHandler(forName: "ShiguangGoogleMap")
        web.stopLoading()
        web.removeFromSuperview()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url == MobileGoogleCoord.hostBaseURL || (url.scheme?.lowercased() == "https" && MobileGoogleCoord.isAllowedGoogleHost(url.host)) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !closed,
              let data = try? JSONSerialization.data(withJSONObject: config),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__sgApi&&window.__sgApi.init(\(json))", completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !closed, let body = message.body as? [String: Any], let name = body["name"] as? String else { return }
        let args = body["args"] as? [Any] ?? []
        switch name {
        case "onPosterReady":
            guard args.count >= 3,
                  let lat = (args[0] as? NSNumber)?.doubleValue,
                  let lng = (args[1] as? NSNumber)?.doubleValue,
                  let zoom = (args[2] as? NSNumber)?.doubleValue else {
                onFail?("谷歌底图视角无效")
                return
            }
            onReady?(lat, lng, zoom, web)
        case "onAuthFailure":
            onFail?("谷歌地图 API Key 鉴权失败")
        case "onError":
            onFail?(args.first as? String ?? "谷歌海报底图加载失败")
        default: break
        }
    }
}
