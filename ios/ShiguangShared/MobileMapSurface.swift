import CoreLocation
import MapKit
import UIKit
#if SHIGUANG_AMAP
import AMapFoundationKit
import MAMapKit
#endif

enum MobileMapProvider: String, CaseIterable {
    case offline
    case apple
    case amap
}

enum MobileMapStyle: String {
    case standard
    case satellite
}

@MainActor
final class MobileMapPreferences {
    private let defaults = UserDefaults.standard
    private let providerKey = "shiguang-mobile-map-provider"
    private let amapKey = "amap-ios-key"
    private let consentKey = "amap-ios-consent"
    private let styleKey = "shiguang-mobile-map-style"
    private var activeProvider: MobileMapProvider?
    private(set) var diagnostics: [[Any]] = []

    var mapStyle: MobileMapStyle {
        get { defaults.string(forKey: styleKey).flatMap(MobileMapStyle.init(rawValue:)) ?? .standard }
        set { defaults.set(newValue.rawValue, forKey: styleKey) }
    }

    var providers: [MobileMapProvider] {
        #if SHIGUANG_AMAP
        [.offline, .apple, .amap]
        #else
        [.offline, .apple]
        #endif
    }

    var bundledKey: String {
        guard let url = Bundle.main.url(forResource: "ios-map-key", withExtension: "txt", subdirectory: "AlbumResources"),
              let contents = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        let value = contents.trimmingCharacters(in: .whitespacesAndNewlines)
        return validAMapKey(value) ? value : ""
    }

    var customKey: String? {
        guard let value = defaults.string(forKey: amapKey), validAMapKey(value) else { return nil }
        return value
    }

    var key: String { customKey ?? bundledKey }

    var amapConfigured: Bool {
        providers.contains(.amap) && !key.isEmpty && defaults.bool(forKey: consentKey)
    }

    var preferred: MobileMapProvider {
        guard let raw = defaults.string(forKey: providerKey), let provider = MobileMapProvider(rawValue: raw),
              providers.contains(provider), provider != .amap || amapConfigured else { return .apple }
        return provider
    }

    var selected: MobileMapProvider { activeProvider ?? preferred }

    @discardableResult
    func select(_ provider: MobileMapProvider) -> Bool {
        guard providers.contains(provider), provider != .amap || amapConfigured else { return false }
        activeProvider = provider
        defaults.set(provider.rawValue, forKey: providerKey)
        return true
    }

    func fallback(to provider: MobileMapProvider) {
        activeProvider = provider
    }

    func retry() {
        activeProvider = nil
    }

    func log(_ message: String) {
        diagnostics.append([Date().timeIntervalSince1970 * 1000, message])
        if diagnostics.count > 80 { diagnostics.removeFirst(diagnostics.count - 80) }
        NSLog("[ShiguangMap] %@", message)
    }

    func saveAMapKey(_ value: String) {
        let value = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { disableAMap(); return }
        guard providers.contains(.amap), validAMapKey(value) else { return }
        defaults.set(value, forKey: amapKey)
        defaults.set(true, forKey: consentKey)
    }

    @discardableResult
    func useBundledAMapKey() -> Bool {
        guard providers.contains(.amap), !bundledKey.isEmpty else { return false }
        defaults.removeObject(forKey: amapKey)
        defaults.set(true, forKey: consentKey)
        return true
    }

    func disableAMap() {
        let wasAMap = selected == .amap || preferred == .amap
        defaults.set(false, forKey: consentKey)
        if wasAMap { select(.apple) }
    }

    private func validAMapKey(_ value: String) -> Bool {
        value.range(of: "^[0-9a-fA-F]{32}$", options: .regularExpression) != nil
    }
}

struct MobileMapViewport {
    let center: CLLocationCoordinate2D
    let scale: Double
    let size: CGSize
}

@MainActor
protocol MobileMapSurface: AnyObject {
    var view: UIView { get }
    var region: MKCoordinateRegion { get }
    var cameraCenter: CLLocationCoordinate2D { get }
    /// Provider-native scale (larger values show a wider view). Keeping it
    /// separately avoids changing the user's zoom on long-distance transfers.
    var cameraScale: Double { get }
    var cameraScaleRange: ClosedRange<Double> { get }
    var horizontalMeters: Double { get }
    var onChange: ((Bool) -> Void)? { get set }
    var onInteraction: ((Bool) -> Void)? { get set }
    var onLoaded: (() -> Void)? { get set }
    var onFailure: ((String) -> Void)? { get set }
    var viewportIsRendered: Bool { get }
    func project(_ coordinate: CLLocationCoordinate2D) -> CGPoint
    func unproject(_ point: CGPoint) -> CLLocationCoordinate2D
    func camera(_ region: MKCoordinateRegion, animated: Bool)
    func center(_ coordinate: CLLocationCoordinate2D, animated: Bool)
    func zoom(by factor: Double, animated: Bool)
    func camera(center: CLLocationCoordinate2D, scale: Double, animated: Bool)
    func scale(forHorizontalMeters meters: Double, at coordinate: CLLocationCoordinate2D) -> Double?
    func appearance(dark: Bool, simplified: Bool, style: MobileMapStyle)
    func confirmRendered(_ completion: @escaping (Bool) -> Void)
    func frozenBasemap() -> UIImage?
}

extension MobileMapSurface {
    var viewport: MobileMapViewport {
        MobileMapViewport(center: cameraCenter, scale: cameraScale, size: view.bounds.size)
    }

    func matches(_ viewport: MobileMapViewport) -> Bool {
        guard viewport.size.width > 0, viewport.size.height > 0,
              view.bounds.size == viewport.size, viewport.scale.isFinite, viewport.scale > 0,
              cameraScale.isFinite, cameraScale > 0, abs(log(cameraScale / viewport.scale)) < 0.015 else { return false }
        let point = project(viewport.center)
        let actual = project(cameraCenter)
        return point.x.isFinite && point.y.isFinite && actual.x.isFinite && actual.y.isFinite
            && abs(point.x - actual.x) <= 4 && abs(point.y - actual.y) <= 4
    }

    func camera(_ viewport: MobileMapViewport) {
        camera(center: viewport.center, scale: viewport.scale, animated: false)
    }

    func scaleForWidth(_ meters: Double, measuredWidth: Double) -> Double? {
        guard meters.isFinite, meters > 0, measuredWidth.isFinite, measuredWidth > 0, cameraScale.isFinite, cameraScale > 0 else { return nil }
        let desired = cameraScale * meters / measuredWidth
        return max(cameraScaleRange.lowerBound, min(cameraScaleRange.upperBound, desired))
    }
}

@MainActor
final class AppleMapSurface: NSObject, MobileMapSurface, MKMapViewDelegate {
    private let map = MKMapView(frame: .zero)
    private var userMovement = false
    private var interactionActive = false
    private var renderedViewport: MobileMapViewport?
    private var simplifiedLabels = false
    private var appliedStyle: MobileMapStyle?
    var onChange: ((Bool) -> Void)?
    var onInteraction: ((Bool) -> Void)?
    var onLoaded: (() -> Void)?
    var onFailure: ((String) -> Void)?

    var view: UIView { map }
    var region: MKCoordinateRegion { map.region }
    var cameraCenter: CLLocationCoordinate2D { map.centerCoordinate }
    var cameraScale: Double { map.camera.centerCoordinateDistance }
    var horizontalMeters: Double {
        let latitude = max(-85, min(85, cameraCenter.latitude))
        return map.visibleMapRect.size.width * MKMetersPerMapPointAtLatitude(latitude)
    }
    var viewportIsRendered: Bool { renderedViewport.map(matches) == true }
    var cameraScaleRange: ClosedRange<Double> {
        map.cameraZoomRange.minCenterCoordinateDistance...map.cameraZoomRange.maxCenterCoordinateDistance
    }

    override init() {
        super.init()
        map.delegate = self
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        map.isZoomEnabled = true
        if let range = MKMapView.CameraZoomRange(minCenterCoordinateDistance: 10, maxCenterCoordinateDistance: 30_000_000) {
            map.setCameraZoomRange(range, animated: false)
        }
        map.showsCompass = false
        map.showsScale = false
    }

    func project(_ coordinate: CLLocationCoordinate2D) -> CGPoint {
        map.convert(coordinate, toPointTo: map)
    }

    func unproject(_ point: CGPoint) -> CLLocationCoordinate2D {
        map.convert(point, toCoordinateFrom: map)
    }

    func camera(_ region: MKCoordinateRegion, animated: Bool) {
        userMovement = false
        renderedViewport = nil
        map.setRegion(region, animated: animated)
    }

    func center(_ coordinate: CLLocationCoordinate2D, animated: Bool) {
        camera(center: coordinate, scale: cameraScale, animated: animated)
    }

    func zoom(by factor: Double, animated: Bool) {
        camera(center: map.centerCoordinate, scale: cameraScale * factor, animated: animated)
    }

    func camera(center: CLLocationCoordinate2D, scale: Double, animated: Bool) {
        userMovement = false
        let distance = max(cameraScaleRange.lowerBound, min(cameraScaleRange.upperBound, scale))
        if !matches(MobileMapViewport(center: center, scale: distance, size: map.bounds.size)) { renderedViewport = nil }
        let camera = MKMapCamera(lookingAtCenter: center, fromDistance: distance, pitch: 0, heading: 0)
        map.setCamera(camera, animated: animated)
    }

    func scale(forHorizontalMeters meters: Double, at coordinate: CLLocationCoordinate2D) -> Double? {
        // MapKit's center-coordinate distance is a ground-scale distance in
        // meters. Calibrate against the actual visible width of this device.
        scaleForWidth(meters, measuredWidth: horizontalMeters)
    }

    func appearance(dark: Bool, simplified: Bool, style: MobileMapStyle) {
        let theme: UIUserInterfaceStyle = dark ? .dark : .light
        if map.overrideUserInterfaceStyle != theme { renderedViewport = nil; map.overrideUserInterfaceStyle = theme }
        guard appliedStyle != style || simplifiedLabels != simplified else { return }
        let pose = viewport
        appliedStyle = style
        simplifiedLabels = simplified
        renderedViewport = nil
        switch style {
        case .satellite:
            map.preferredConfiguration = MKImageryMapConfiguration(elevationStyle: .flat)
        case .standard:
            let configuration = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: simplified ? .muted : .default)
            configuration.pointOfInterestFilter = simplified ? .excludingAll : .includingAll
            map.preferredConfiguration = configuration
        }
        if pose.size.width > 0, pose.size.height > 0, pose.scale.isFinite, pose.scale > 0, !matches(pose) { camera(pose) }
    }

    private func hasGesture(_ view: UIView) -> Bool {
        if view.gestureRecognizers?.contains(where: { $0.state == .began || $0.state == .changed }) == true { return true }
        return view.subviews.contains(where: hasGesture)
    }

    func mapView(_ mapView: MKMapView, regionWillChangeAnimated animated: Bool) {
        userMovement = hasGesture(mapView)
        if userMovement && !interactionActive { interactionActive = true; onInteraction?(true) }
    }

    func mapViewDidChangeVisibleRegion(_ mapView: MKMapView) {
        if let renderedViewport, !matches(renderedViewport) { self.renderedViewport = nil }
        onChange?(false)
    }

    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        let wasUser = userMovement || interactionActive
        userMovement = false
        if let renderedViewport, !matches(renderedViewport) { self.renderedViewport = nil }
        onChange?(wasUser)
        if interactionActive { interactionActive = false; onInteraction?(false) }
    }

    func mapViewDidFinishLoadingMap(_ mapView: MKMapView) { onLoaded?() }

    func mapViewWillStartRenderingMap(_ mapView: MKMapView) { renderedViewport = nil }

    func mapViewDidFinishRenderingMap(_ mapView: MKMapView, fullyRendered: Bool) {
        renderedViewport = fullyRendered ? viewport : nil
        if fullyRendered { onLoaded?() }
    }

    func confirmRendered(_ completion: @escaping (Bool) -> Void) {
        completion(viewportIsRendered)
    }

    func frozenBasemap() -> UIImage? {
        guard viewportIsRendered, map.bounds.width > 0, map.bounds.height > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = min(2, map.window?.screen.scale ?? UIScreen.main.scale)
        var captured = false
        let image = UIGraphicsImageRenderer(size: map.bounds.size, format: format).image { _ in
            captured = map.drawHierarchy(in: CGRect(origin: .zero, size: map.bounds.size), afterScreenUpdates: false)
        }
        return captured ? image : nil
    }

    func mapViewDidFailLoadingMap(_ mapView: MKMapView, withError error: Error) {
        let failure = error as NSError
        onFailure?("苹果地图瓦片加载失败（\(failure.domain) \(failure.code)）")
    }
}

#if SHIGUANG_AMAP
@MainActor
final class AMapSurface: NSObject, MobileMapSurface, @preconcurrency MAMapViewDelegate {
    private let map: MAMapView
    private var renderedViewport: MobileMapViewport?
    private var renderedImage: UIImage?
    private var renderRevision = 0
    private var observedViewport: MobileMapViewport?
    private var interactionActive = false
    var onChange: ((Bool) -> Void)?
    var onInteraction: ((Bool) -> Void)?
    var onLoaded: (() -> Void)?
    var onFailure: ((String) -> Void)?

    var view: UIView { map }
    var cameraCenter: CLLocationCoordinate2D { original(map.centerCoordinate) }
    var cameraScale: Double { pow(2, -Double(map.zoomLevel)) }
    var horizontalMeters: Double { Double(map.bounds.width) * map.metersPerPoint(forZoomLevel: map.zoomLevel) }
    var viewportIsRendered: Bool { renderedViewport.map(matches) == true }
    var cameraScaleRange: ClosedRange<Double> {
        pow(2, -Double(map.maxZoomLevel))...pow(2, -Double(map.minZoomLevel))
    }
    var region: MKCoordinateRegion {
        let value = map.region
        return MKCoordinateRegion(center: original(value.center), span: MKCoordinateSpan(latitudeDelta: value.span.latitudeDelta,
                                                                                         longitudeDelta: value.span.longitudeDelta))
    }

    init(key: String) {
        MAMapView.updatePrivacyShow(.didShow, privacyInfo: .didContain)
        MAMapView.updatePrivacyAgree(.didAgree)
        AMapServices.shared().enableHTTPS = true
        AMapServices.shared().apiKey = key
        map = MAMapView(frame: .zero)
        super.init()
        map.delegate = self
        map.isRotateEnabled = false
        map.isRotateCameraEnabled = false
        map.showsCompass = false
        map.showsScale = false
    }

    // The SDK draws GCJ-02 in mainland China. Repeatedly correcting the
    // forward conversion maps its viewport back to the stored photo GPS values.
    private func original(_ converted: CLLocationCoordinate2D) -> CLLocationCoordinate2D {
        var result = converted
        for _ in 0..<3 {
            let projected = AMapCoordinateConvert(result, .GPS)
            result.latitude += converted.latitude - projected.latitude
            result.longitude += converted.longitude - projected.longitude
        }
        return result
    }

    func project(_ coordinate: CLLocationCoordinate2D) -> CGPoint {
        map.convert(AMapCoordinateConvert(coordinate, .GPS), toPointTo: map)
    }

    func unproject(_ point: CGPoint) -> CLLocationCoordinate2D {
        original(map.convert(point, toCoordinateFrom: map))
    }

    func camera(_ region: MKCoordinateRegion, animated: Bool) {
        let span = MACoordinateSpanMake(region.span.latitudeDelta, region.span.longitudeDelta)
        map.setRegion(MACoordinateRegionMake(AMapCoordinateConvert(region.center, .GPS), span), animated: animated)
    }

    func center(_ coordinate: CLLocationCoordinate2D, animated: Bool) {
        map.setCenter(AMapCoordinateConvert(coordinate, .GPS), animated: animated)
    }

    func zoom(by factor: Double, animated: Bool) {
        let level = max(map.minZoomLevel, min(map.maxZoomLevel, map.zoomLevel - CGFloat(log2(factor))))
        map.setZoomLevel(level, animated: animated)
    }

    func camera(center: CLLocationCoordinate2D, scale: Double, animated: Bool) {
        guard let status = map.getMapStatus() else { return }
        let level = max(map.minZoomLevel, min(map.maxZoomLevel, CGFloat(-log2(scale))))
        status.centerCoordinate = AMapCoordinateConvert(center, .GPS)
        status.zoomLevel = level
        map.setMapStatus(status, animated: animated)
    }

    func scale(forHorizontalMeters meters: Double, at coordinate: CLLocationCoordinate2D) -> Double? {
        // At a fixed Mercator zoom, screen width in ground meters scales
        // with latitude. Convert the target city's width before changing zoom.
        let here = cos(max(-85, min(85, cameraCenter.latitude)) * .pi / 180)
        let there = cos(max(-85, min(85, coordinate.latitude)) * .pi / 180)
        return scaleForWidth(meters, measuredWidth: horizontalMeters * there / here)
    }

    func appearance(dark: Bool, simplified: Bool, style: MobileMapStyle) {
        let type: MAMapType = style == .satellite ? .satellite : dark ? .standardNight : .standard
        let typeChanged = map.mapType != type
        let labelsChanged = map.isShowsLabels == simplified
        guard typeChanged || labelsChanged else { return }
        let pose = viewport
        // A screenshot from the old basemap must not satisfy a wait on the
        // same camera coordinates after switching imagery or labels.
        renderRevision += 1
        renderedViewport = nil; renderedImage = nil
        if typeChanged { map.mapType = type }
        if labelsChanged { map.isShowsLabels = !simplified }
        if pose.size.width > 0, pose.size.height > 0, pose.scale.isFinite, pose.scale > 0, !matches(pose) { camera(pose) }
    }

    func mapViewRegionChanged(_ mapView: MAMapView!) {
        if observedViewport.map(matches) != true { observedViewport = viewport; renderRevision += 1 }
        if let renderedViewport, !matches(renderedViewport) { self.renderedViewport = nil }
        onChange?(false)
    }

    func mapView(_ mapView: MAMapView!, regionWillChangeAnimated animated: Bool, wasUserAction: Bool) {
        if wasUserAction && !interactionActive { interactionActive = true; onInteraction?(true) }
    }

    func mapView(_ mapView: MAMapView!, regionDidChangeAnimated animated: Bool, wasUserAction: Bool) {
        if let renderedViewport, !matches(renderedViewport) { self.renderedViewport = nil }
        onChange?(wasUserAction)
        if interactionActive { interactionActive = false; onInteraction?(false) }
    }

    func confirmRendered(_ completion: @escaping (Bool) -> Void) {
        if viewportIsRendered { completion(true); return }
        let current = viewport
        let revision = renderRevision
        guard current.size.width > 0, current.size.height > 0 else { completion(false); return }
        map.takeSnapshot(in: map.bounds, timeoutInterval: 2, completionBlock: { [weak self] image, state in
            Task { @MainActor in
                let ready = state == 1 && image != nil && self?.renderRevision == revision && self?.matches(current) == true
                if ready { self?.renderedViewport = current; self?.renderedImage = image }
                completion(ready)
            }
        })
    }

    func frozenBasemap() -> UIImage? { viewportIsRendered ? renderedImage : nil }

    func mapViewDidFinishLoadingMap(_ mapView: MAMapView!) { onLoaded?() }

    func mapViewDidFailLoadingMap(_ mapView: MAMapView!, withError error: Error!) {
        let failure = error as NSError?
        onFailure?("高德地图加载失败（\(failure?.domain ?? "SDK") \(failure?.code ?? 0)）")
    }
}
#endif
