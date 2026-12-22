import CoreLocation
import MapKit
import UIKit
import WebKit
#if SHIGUANG_AMAP
import AMapFoundationKit
import MAMapKit
#endif

enum MobileMapProvider: String, CaseIterable {
    case offline
    case apple
    case amap
    case google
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
    private let googleApiKey = "google-ios-key"
    private let googleConsentKey = "google-ios-consent"
    private let styleKey = "shiguang-mobile-map-style"
    private var activeProvider: MobileMapProvider?
    private(set) var diagnostics: [[Any]] = []

    var mapStyle: MobileMapStyle {
        get { defaults.string(forKey: styleKey).flatMap(MobileMapStyle.init(rawValue:)) ?? .standard }
        set { defaults.set(newValue.rawValue, forKey: styleKey) }
    }

    var providers: [MobileMapProvider] {
        #if SHIGUANG_AMAP
        [.offline, .apple, .amap, .google]
        #else
        [.offline, .apple, .google]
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

    var bundledGoogleKey: String {
        guard let url = Bundle.main.url(forResource: "google-map-key", withExtension: "txt", subdirectory: "AlbumResources"),
              let contents = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        let value = contents.trimmingCharacters(in: .whitespacesAndNewlines)
        return MobileGoogleCoord.isValidApiKey(value) ? value : ""
    }

    var customGoogleKey: String? {
        guard let value = defaults.string(forKey: googleApiKey), MobileGoogleCoord.isValidApiKey(value) else { return nil }
        return value
    }

    var googleKey: String { customGoogleKey ?? bundledGoogleKey }

    var googleConfigured: Bool {
        providers.contains(.google) && !googleKey.isEmpty && defaults.bool(forKey: googleConsentKey)
    }

    var preferred: MobileMapProvider {
        guard let raw = defaults.string(forKey: providerKey), let provider = MobileMapProvider(rawValue: raw),
              providers.contains(provider),
              (provider != .amap || amapConfigured),
              (provider != .google || googleConfigured) else { return .apple }
        return provider
    }

    var selected: MobileMapProvider { activeProvider ?? preferred }

    @discardableResult
    func select(_ provider: MobileMapProvider) -> Bool {
        guard providers.contains(provider),
              (provider != .amap || amapConfigured),
              (provider != .google || googleConfigured) else { return false }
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

    func saveGoogleKey(_ value: String) {
        let value = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { disableGoogle(); return }
        guard providers.contains(.google), MobileGoogleCoord.isValidApiKey(value) else { return }
        defaults.set(value, forKey: googleApiKey)
        defaults.set(true, forKey: googleConsentKey)
    }

    @discardableResult
    func useBundledGoogleKey() -> Bool {
        guard providers.contains(.google), !bundledGoogleKey.isEmpty else { return false }
        defaults.removeObject(forKey: googleApiKey)
        defaults.set(true, forKey: googleConsentKey)
        return true
    }

    func disableGoogle() {
        let wasGoogle = selected == .google || preferred == .google
        defaults.set(false, forKey: googleConsentKey)
        if wasGoogle { select(.apple) }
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
    var rendersHeatmapInternally: Bool { get }
    func project(_ coordinate: CLLocationCoordinate2D) -> CGPoint
    func unproject(_ point: CGPoint) -> CLLocationCoordinate2D
    func camera(_ region: MKCoordinateRegion, animated: Bool)
    func center(_ coordinate: CLLocationCoordinate2D, animated: Bool)
    func zoom(by factor: Double, animated: Bool)
    func camera(center: CLLocationCoordinate2D, scale: Double, animated: Bool)
    func scale(forHorizontalMeters meters: Double, at coordinate: CLLocationCoordinate2D) -> Double?
    func appearance(dark: Bool, simplified: Bool, style: MobileMapStyle)
    func setMapElements(_ elements: [String: Bool])
    func setHeatmap(_ points: [(CLLocationCoordinate2D, Int)], visible: Bool)
    func confirmRendered(_ completion: @escaping (Bool) -> Void)
    func frozenBasemap() -> UIImage?
    func tearDown()
}

extension MobileMapSurface {
    var rendersHeatmapInternally: Bool { false }
    func setMapElements(_ elements: [String: Bool]) { }
    func setHeatmap(_ points: [(CLLocationCoordinate2D, Int)], visible: Bool) { }
    func tearDown() { }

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

/// Shared Google Maps coordinate projection, China Mainland WGS-84 <-> GCJ-02 correction,
/// and WKWebView host allowlist matching Android's GoogleMapProjection.java.
enum MobileGoogleCoord {
    static let maxMercatorLat = 85.05112878
    static let hostBaseURL = URL(string: "https://appassets.androidplatform.net/")!
    private static let krasovskyA = 6_378_245.0
    private static let krasovskyEE = 0.00669342162296594323

    static func isValidApiKey(_ value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.range(of: "^[A-Za-z0-9_-]{20,128}$", options: .regularExpression) != nil
    }

    static func isAllowedGoogleHost(_ host: String?) -> Bool {
        guard let h = host?.lowercased(), !h.isEmpty else { return false }
        let allowed = ["googleapis.com", "gstatic.com", "google.com", "googleusercontent.com", "ggpht.com"]
        return allowed.contains { h == $0 || h.hasSuffix("." + $0) }
    }

    /// Bridges Android's window.ShiguangGoogleMap interface onto WKWebView messageHandlers.
    static let bridgeShimScript = """
    (function () {
      var names = ['onReady', 'onTilesLoaded', 'onCameraMove', 'onCameraIdle', 'onTap', 'onAuthFailure', 'onError', 'onPosterReady', 'onSearchResult'];
      var proxy = {};
      for (var i = 0; i < names.length; i++) {
        (function (name) {
          proxy[name] = function () {
            try {
              var args = Array.prototype.slice.call(arguments);
              window.webkit.messageHandlers.ShiguangGoogleMap.postMessage({ name: name, args: args });
            } catch (_) {}
          };
        })(names[i]);
      }
      window.ShiguangGoogleMap = proxy;
    })();
    """

    static func bundledHostHTML() -> String? {
        guard let url = Bundle.main.url(forResource: "google-map", withExtension: "html", subdirectory: "MobileWeb") else { return nil }
        return try? String(contentsOf: url, encoding: .utf8)
    }

    /// Returns true only inside China Mainland where Google road tiles use GCJ-02 (excludes HK/Macau/Taiwan/overseas).
    static func needsGcj02(lat: Double, lng: Double) -> Bool {
        if lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271 { return false }
        if lat >= 21.8 && lat <= 25.4 && lng >= 119.3 && lng <= 122.1 { return false } // Taiwan
        if lat >= 22.12 && lat <= 22.56 && lng >= 113.82 && lng <= 114.44 { return false } // Hong Kong
        if lat >= 22.10 && lat <= 22.22 && lng >= 113.52 && lng <= 113.60 { return false } // Macau
        return true
    }

    static func wgs84ToGcj02(_ coord: CLLocationCoordinate2D) -> CLLocationCoordinate2D {
        guard coord.latitude.isFinite, coord.longitude.isFinite,
              needsGcj02(lat: coord.latitude, lng: coord.longitude) else { return coord }
        let (dLat, dLng) = gcjOffset(lat: coord.latitude, lng: coord.longitude)
        return CLLocationCoordinate2D(latitude: coord.latitude + dLat, longitude: coord.longitude + dLng)
    }

    static func gcj02ToWgs84(_ coord: CLLocationCoordinate2D) -> CLLocationCoordinate2D {
        guard coord.latitude.isFinite, coord.longitude.isFinite,
              needsGcj02(lat: coord.latitude, lng: coord.longitude) else { return coord }
        var lat = coord.latitude
        var lng = coord.longitude
        for _ in 0..<3 {
            let projected = wgs84ToGcj02(CLLocationCoordinate2D(latitude: lat, longitude: lng))
            lat += coord.latitude - projected.latitude
            lng += coord.longitude - projected.longitude
        }
        return CLLocationCoordinate2D(latitude: lat, longitude: lng)
    }

    static func toGoogle(_ wgs: CLLocationCoordinate2D, satellite: Bool) -> CLLocationCoordinate2D {
        satellite ? wgs : wgs84ToGcj02(wgs)
    }

    static func fromGoogle(_ google: CLLocationCoordinate2D, satellite: Bool) -> CLLocationCoordinate2D {
        satellite ? google : gcj02ToWgs84(google)
    }

    static func clampLat(_ lat: Double) -> Double { max(-maxMercatorLat, min(maxMercatorLat, lat)) }

    static func mercatorX(_ lng: Double) -> Double { (lng + 180.0) / 360.0 }

    static func mercatorY(_ lat: Double) -> Double {
        let sinLat = sin(clampLat(lat) * .pi / 180.0)
        return 0.5 - log((1.0 + sinLat) / (1.0 - sinLat)) / (4.0 * .pi)
    }

    static func inverseMercatorLat(_ y: Double) -> Double {
        let clamped = max(0.0, min(1.0, y))
        let angle = .pi * (1.0 - 2.0 * clamped)
        return clampLat(180.0 / .pi * atan(0.5 * (exp(angle) - exp(-angle))))
    }

    static func worldPoints(zoom: Double) -> Double { 256.0 * pow(2.0, zoom) }

    static func project(_ wgs: CLLocationCoordinate2D, centerGoogle: CLLocationCoordinate2D,
                        zoom: Double, size: CGSize, satellite: Bool) -> CGPoint {
        let g = toGoogle(wgs, satellite: satellite)
        let world = worldPoints(zoom: zoom)
        var dx = (mercatorX(g.longitude) - mercatorX(centerGoogle.longitude)) * world
        if dx > world / 2 { dx -= world }
        else if dx < -world / 2 { dx += world }
        let dy = (mercatorY(g.latitude) - mercatorY(centerGoogle.latitude)) * world
        return CGPoint(x: size.width / 2 + CGFloat(dx), y: size.height / 2 + CGFloat(dy))
    }

    static func unproject(_ point: CGPoint, centerGoogle: CLLocationCoordinate2D,
                          zoom: Double, size: CGSize, satellite: Bool) -> CLLocationCoordinate2D {
        let world = worldPoints(zoom: zoom)
        guard world > 0 else { return fromGoogle(centerGoogle, satellite: satellite) }
        let dx = Double(point.x - size.width / 2) / world
        let dy = Double(point.y - size.height / 2) / world
        var lng = (mercatorX(centerGoogle.longitude) + dx) * 360.0 - 180.0
        lng = (lng + 540.0).truncatingRemainder(dividingBy: 360.0) - 180.0
        let lat = inverseMercatorLat(mercatorY(centerGoogle.latitude) + dy)
        return fromGoogle(CLLocationCoordinate2D(latitude: lat, longitude: lng), satellite: satellite)
    }

    private static func gcjOffset(lat: Double, lng: Double) -> (Double, Double) {
        let x = lng - 105.0
        let y = lat - 35.0
        var dLat = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * sqrt(abs(x))
        dLat += (20.0 * sin(6.0 * x * .pi) + 20.0 * sin(2.0 * x * .pi)) * 2.0 / 3.0
        dLat += (20.0 * sin(y * .pi) + 40.0 * sin(y / 3.0 * .pi)) * 2.0 / 3.0
        dLat += (160.0 * sin(y / 12.0 * .pi) + 320.0 * sin(y * .pi / 30.0)) * 2.0 / 3.0
        var dLng = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * sqrt(abs(x))
        dLng += (20.0 * sin(6.0 * x * .pi) + 20.0 * sin(2.0 * x * .pi)) * 2.0 / 3.0
        dLng += (20.0 * sin(x * .pi) + 40.0 * sin(x / 3.0 * .pi)) * 2.0 / 3.0
        dLng += (150.0 * sin(x / 12.0 * .pi) + 300.0 * sin(x / 30.0 * .pi)) * 2.0 / 3.0
        let radLat = lat / 180.0 * .pi
        var magic = sin(radLat)
        magic = 1.0 - krasovskyEE * magic * magic
        let sqrtMagic = sqrt(magic)
        dLat = (dLat * 180.0) / ((krasovskyA * (1.0 - krasovskyEE)) / (magic * sqrtMagic) * .pi)
        dLng = (dLng * 180.0) / (krasovskyA / sqrtMagic * cos(radLat) * .pi)
        return (dLat, dLng)
    }
}

@MainActor
private final class WeakGoogleMessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// Isolated Google Maps JS API surface running inside a dedicated WKWebView with
/// China Mainland WGS-84 <-> GCJ-02 alignment, customizable map elements, and in-WebView Canvas heatmap.
@MainActor
final class GoogleMapSurface: NSObject, MobileMapSurface, WKNavigationDelegate, WKScriptMessageHandler {
    private let apiKey: String
    private let web: WKWebView
    private var pageLoaded = false
    private var mapReady = false
    private var darkMode = false
    private var simplifiedLabels = false
    private var mapStyle: MobileMapStyle = .standard
    private var mapElements: [String: Bool] = [
        "cities": true, "roads": true, "poi": false, "transit": false, "parks": false, "soften": true,
    ]
    private var centerGoogle = CLLocationCoordinate2D(latitude: 35.68, longitude: 139.76)
    private var zoomLevel: Double = 4.0
    private var renderedViewport: MobileMapViewport?
    private var interactionActive = false
    private var pendingHeatmap: (points: [(CLLocationCoordinate2D, Int)], visible: Bool)?
    var onChange: ((Bool) -> Void)?
    var onInteraction: ((Bool) -> Void)?
    var onLoaded: (() -> Void)?
    var onFailure: ((String) -> Void)?

    var view: UIView { web }
    var rendersHeatmapInternally: Bool { true }
    var cameraCenter: CLLocationCoordinate2D {
        MobileGoogleCoord.fromGoogle(centerGoogle, satellite: mapStyle == .satellite)
    }
    var cameraScale: Double { pow(2.0, -zoomLevel) }
    var cameraScaleRange: ClosedRange<Double> { pow(2.0, -20.0)...pow(2.0, -2.0) }
    var horizontalMeters: Double {
        let metersPerPoint = 156_543.03392 * cos(max(-85, min(85, cameraCenter.latitude)) * .pi / 180.0) / pow(2.0, zoomLevel)
        return max(10, Double(max(1, web.bounds.width)) * metersPerPoint)
    }
    var viewportIsRendered: Bool { mapReady && renderedViewport.map(matches) == true }
    var region: MKCoordinateRegion {
        let world = MobileGoogleCoord.worldPoints(zoom: zoomLevel)
        let lngDelta = max(0.0005, min(360.0, Double(max(1, web.bounds.width)) / max(1, world) * 360.0))
        let top = MobileGoogleCoord.unproject(CGPoint(x: web.bounds.midX, y: 0), centerGoogle: centerGoogle,
                                              zoom: zoomLevel, size: web.bounds.size, satellite: mapStyle == .satellite)
        let bottom = MobileGoogleCoord.unproject(CGPoint(x: web.bounds.midX, y: web.bounds.height), centerGoogle: centerGoogle,
                                                 zoom: zoomLevel, size: web.bounds.size, satellite: mapStyle == .satellite)
        let latDelta = max(0.0005, min(170.0, abs(top.latitude - bottom.latitude)))
        return MKCoordinateRegion(center: cameraCenter, span: MKCoordinateSpan(latitudeDelta: latDelta, longitudeDelta: lngDelta))
    }

    init(apiKey: String) {
        self.apiKey = apiKey
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.addUserScript(WKUserScript(
            source: MobileGoogleCoord.bridgeShimScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        config.userContentController.add(WeakGoogleMessageProxy(target: self), name: "ShiguangGoogleMap")
        web.navigationDelegate = self
        web.isOpaque = true
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        if let html = MobileGoogleCoord.bundledHostHTML() {
            web.loadHTMLString(html, baseURL: MobileGoogleCoord.hostBaseURL)
        } else {
            onFailure?("缺少谷歌地图模板文件")
        }
    }

    func tearDown() {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "ShiguangGoogleMap")
        web.stopLoading()
    }

    func project(_ coordinate: CLLocationCoordinate2D) -> CGPoint {
        MobileGoogleCoord.project(coordinate, centerGoogle: centerGoogle, zoom: zoomLevel,
                                  size: web.bounds.size, satellite: mapStyle == .satellite)
    }

    func unproject(_ point: CGPoint) -> CLLocationCoordinate2D {
        MobileGoogleCoord.unproject(point, centerGoogle: centerGoogle, zoom: zoomLevel,
                                    size: web.bounds.size, satellite: mapStyle == .satellite)
    }

    func camera(_ region: MKCoordinateRegion, animated: Bool) {
        let spanLng = max(0.0005, region.span.longitudeDelta)
        let width = Double(max(240, web.bounds.width))
        let z = max(2.0, min(20.0, log2(width * 360.0 / (spanLng * 256.0))))
        camera(center: region.center, scale: pow(2.0, -z), animated: animated)
    }

    func center(_ coordinate: CLLocationCoordinate2D, animated: Bool) {
        camera(center: coordinate, scale: cameraScale, animated: animated)
    }

    func zoom(by factor: Double, animated: Bool) {
        let nextZoom = max(2.0, min(20.0, zoomLevel - log2(factor)))
        camera(center: cameraCenter, scale: pow(2.0, -nextZoom), animated: animated)
    }

    func camera(center: CLLocationCoordinate2D, scale: Double, animated: Bool) {
        let nextZoom = max(2.0, min(20.0, -log2(max(cameraScaleRange.lowerBound, min(cameraScaleRange.upperBound, scale)))))
        let nextGoogle = MobileGoogleCoord.toGoogle(center, satellite: mapStyle == .satellite)
        centerGoogle = nextGoogle
        zoomLevel = nextZoom
        renderedViewport = nil
        if mapReady {
            eval("window.__sgApi&&window.__sgApi.setCamera(\(nextGoogle.latitude),\(nextGoogle.longitude),\(nextZoom),\(animated ? "true" : "false"))")
        }
    }

    func scale(forHorizontalMeters meters: Double, at coordinate: CLLocationCoordinate2D) -> Double? {
        let here = cos(max(-85, min(85, cameraCenter.latitude)) * .pi / 180.0)
        let there = cos(max(-85, min(85, coordinate.latitude)) * .pi / 180.0)
        return scaleForWidth(meters, measuredWidth: horizontalMeters * there / max(0.05, here))
    }

    func appearance(dark: Bool, simplified: Bool, style: MobileMapStyle) {
        let prevSatellite = mapStyle == .satellite
        let nextSatellite = style == .satellite
        let wgsCenter = cameraCenter
        let changed = darkMode != dark || simplifiedLabels != simplified || mapStyle != style
        darkMode = dark
        simplifiedLabels = simplified
        mapStyle = style
        if prevSatellite != nextSatellite {
            centerGoogle = MobileGoogleCoord.toGoogle(wgsCenter, satellite: nextSatellite)
        }
        guard changed, mapReady else { return }
        renderedViewport = nil
        syncStyle()
        if prevSatellite != nextSatellite {
            eval("window.__sgApi&&window.__sgApi.setCamera(\(centerGoogle.latitude),\(centerGoogle.longitude),\(zoomLevel),false)")
            if let heat = pendingHeatmap { setHeatmap(heat.points, visible: heat.visible) }
        }
    }

    func setMapElements(_ elements: [String: Bool]) {
        for (k, v) in elements { mapElements[k] = v }
        if mapReady { syncStyle() }
    }

    func setHeatmap(_ points: [(CLLocationCoordinate2D, Int)], visible: Bool) {
        pendingHeatmap = (points, visible)
        guard mapReady else { return }
        if !visible || points.isEmpty {
            eval("window.__sgApi&&window.__sgApi.setHeatmap([],false)")
            return
        }
        let sat = mapStyle == .satellite
        var list: [[Double]] = []
        list.reserveCapacity(points.count)
        for (coord, count) in points {
            let g = MobileGoogleCoord.toGoogle(coord, satellite: sat)
            let w = min(3.2, 0.45 + log(Double(max(1, count)) + 1.0) * 0.55)
            list.append([g.latitude, g.longitude, w])
        }
        if let data = try? JSONSerialization.data(withJSONObject: list),
           let json = String(data: data, encoding: .utf8) {
            eval("window.__sgApi&&window.__sgApi.setHeatmap(\(json),true)")
        }
    }

    func confirmRendered(_ completion: @escaping (Bool) -> Void) {
        completion(viewportIsRendered)
    }

    func frozenBasemap() -> UIImage? {
        guard mapReady, web.bounds.width > 0, web.bounds.height > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = min(2, web.window?.screen.scale ?? UIScreen.main.scale)
        var captured = false
        let image = UIGraphicsImageRenderer(size: web.bounds.size, format: format).image { _ in
            captured = web.drawHierarchy(in: CGRect(origin: .zero, size: web.bounds.size), afterScreenUpdates: false)
        }
        return captured ? image : nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url == MobileGoogleCoord.hostBaseURL { decisionHandler(.allow); return }
        if url.scheme?.lowercased() == "https", MobileGoogleCoord.isAllowedGoogleHost(url.host) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        dispatchInit()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let name = body["name"] as? String else { return }
        let args = body["args"] as? [Any] ?? []
        switch name {
        case "onReady":
            updateCameraFromBridge(args)
            mapReady = true
            renderedViewport = viewport
            if let heat = pendingHeatmap { setHeatmap(heat.points, visible: heat.visible) }
            onLoaded?()
        case "onTilesLoaded":
            if mapReady { renderedViewport = viewport; onLoaded?() }
        case "onCameraMove":
            updateCameraFromBridge(args)
            let dragging = args.count > 7 && (args[7] as? Bool == true)
            if dragging && !interactionActive { interactionActive = true; onInteraction?(true) }
            onChange?(false)
        case "onCameraIdle":
            updateCameraFromBridge(args)
            let wasUser = interactionActive
            renderedViewport = viewport
            onChange?(wasUser)
            if interactionActive { interactionActive = false; onInteraction?(false) }
        case "onAuthFailure":
            onFailure?("谷歌地图 API Key 鉴权失败，请检查 Key 与 Maps JavaScript API 权限")
        case "onError":
            let detail = args.first as? String ?? "谷歌地图加载失败"
            onFailure?(detail)
        default: break
        }
    }

    private func updateCameraFromBridge(_ args: [Any]) {
        guard args.count >= 3,
              let lat = (args[0] as? NSNumber)?.doubleValue,
              let lng = (args[1] as? NSNumber)?.doubleValue,
              let z = (args[2] as? NSNumber)?.doubleValue,
              lat.isFinite, lng.isFinite, z.isFinite else { return }
        centerGoogle = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        zoomLevel = max(2.0, min(20.0, z))
    }

    private func dispatchInit() {
        guard pageLoaded else { return }
        let cfg: [String: Any] = [
            "apiKey": apiKey,
            "lat": centerGoogle.latitude,
            "lng": centerGoogle.longitude,
            "zoom": zoomLevel,
            "dark": darkMode,
            "satellite": mapStyle == .satellite,
            "simplifyLabels": simplifiedLabels,
            "cityNames": true,
            "elements": mapElements,
            "posterMode": false,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: cfg),
           let json = String(data: data, encoding: .utf8) {
            eval("window.__sgApi&&window.__sgApi.init(\(json))")
        }
    }

    private func syncStyle() {
        if let data = try? JSONSerialization.data(withJSONObject: mapElements),
           let elJson = String(data: data, encoding: .utf8) {
            eval("window.__sgApi&&window.__sgApi.setStyle(\(darkMode ? "true" : "false"),\(mapStyle == .satellite ? "true" : "false"),\(simplifiedLabels ? "true" : "false"),true,\(elJson))")
        }
    }

    private func eval(_ js: String) {
        web.evaluateJavaScript(js, completionHandler: nil)
    }
}
