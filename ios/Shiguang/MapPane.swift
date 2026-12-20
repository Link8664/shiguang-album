import SwiftUI
import CoreLocation
#if !SHIGUANG_OFFLINE
import MAMapKit
import AMapFoundationKit

struct AlbumMap: UIViewRepresentable {
    let key: String
    let photos: [AlbumPhoto]
    let active: AlbumPhoto?
    let onSelect: (CLLocationCoordinate2D) -> Void
    let onViewport: (AlbumViewport) -> Void
    let onLog: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> MAMapView {
        MAMapView.updatePrivacyShow(.didShow, privacyInfo: .didContain)
        MAMapView.updatePrivacyAgree(.didAgree)
        AMapServices.shared().enableHTTPS = true
        AMapServices.shared().apiKey = key
        let map = MAMapView(frame: CGRect.zero)
        map.delegate = context.coordinator
        map.isRotateEnabled = false
        map.isRotateCameraEnabled = false
        map.showsCompass = false
        map.showsScale = false
        map.showsUserLocation = false
        map.setZoomLevel(4, animated: false)
        map.setCenter(CLLocationCoordinate2D(latitude: 35, longitude: 105), animated: false)
        DispatchQueue.main.async { onLog("启动高德 iOS SDK · 手机直连") }
        return map
    }

    func updateUIView(_ map: MAMapView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.update(map)
    }

    static func dismantleUIView(_ map: MAMapView, coordinator: Coordinator) {
        map.delegate = nil
        if let overlay = coordinator.heat { map.remove(overlay) }
    }

    final class Coordinator: NSObject, MAMapViewDelegate {
        var parent: AlbumMap
        var heat: MAHeatMapTileOverlay?
        private var ids: [String] = []
        private var anchor: String?
        private let started = Date()

        init(_ parent: AlbumMap) { self.parent = parent }

        func update(_ map: MAMapView) {
            let located = parent.photos.filter { $0.coordinate != nil }
            let next = located.map(\.id)
            if next != ids {
                ids = next
                if let heat { map.remove(heat) }
                let nodes = located.compactMap { photo -> MAHeatMapNode? in
                    guard let coordinate = photo.coordinate else { return nil }
                    let node = MAHeatMapNode()
                    node.coordinate = AMapCoordinateConvert(coordinate, .GPS)
                    node.intensity = 1
                    return node
                }
                if !nodes.isEmpty {
                    let overlay = MAHeatMapTileOverlay()
                    overlay.data = nodes
                    overlay.radius = 12
                    overlay.opacity = 0.72
                    heat = overlay
                    map.add(overlay)
                }
            }
            guard let active = parent.active, let coordinate = active.coordinate, anchor != active.id else { return }
            let converted = AMapCoordinateConvert(coordinate, .GPS)
            if anchor == nil {
                map.setZoomLevel(14, animated: false)
                map.setCenter(converted, animated: false)
            } else {
                let point = map.convert(converted, toPointTo: map)
                if !map.bounds.insetBy(dx: map.bounds.width * 0.26, dy: map.bounds.height * 0.26).contains(point) {
                    map.setCenter(converted, animated: true)
                }
            }
            anchor = active.id
        }

        func mapView(_ mapView: MAMapView!, rendererFor overlay: MAOverlay!) -> MAOverlayRenderer! {
            if let heatmap = overlay as? MAHeatMapTileOverlay { return MATileOverlayRenderer(tileOverlay: heatmap) }
            return nil
        }

        func mapViewDidFinishLoadingMap(_ mapView: MAMapView!) {
            parent.onLog("高德 iOS 底图完成 · \(Int(Date().timeIntervalSince(started) * 1000)) ms")
        }

        func mapViewDidFailLoadingMap(_ mapView: MAMapView!, withError error: Error!) {
            if let error = error as NSError? { parent.onLog("高德 iOS 底图失败 · SDK 错误码 \(error.code)") }
        }

        func mapView(_ mapView: MAMapView!, didSingleTappedAt coordinate: CLLocationCoordinate2D) {
            let tapped = mapView.convert(coordinate, toPointTo: mapView)
            let candidates = parent.photos.compactMap { photo -> (CoordinateDistance)? in
                guard let original = photo.coordinate else { return nil }
                let pixel = mapView.convert(AMapCoordinateConvert(original, .GPS), toPointTo: mapView)
                return (original, hypot(tapped.x - pixel.x, tapped.y - pixel.y))
            }
            if let closest = candidates.min(by: { $0.distance < $1.distance }), closest.distance <= 36 {
                parent.onSelect(closest.coordinate)
            }
        }

        func mapView(_ mapView: MAMapView!, mapDidMoveByUser wasUserAction: Bool) {
            if wasUserAction { reportViewport(mapView) }
        }

        func mapView(_ mapView: MAMapView!, mapDidZoomByUser wasUserAction: Bool) {
            if wasUserAction { reportViewport(mapView) }
        }

        private func reportViewport(_ mapView: MAMapView) {
            let region = mapView.region
            let center = region.center
            let closest = parent.photos.compactMap(\.coordinate).map { original in
                (original, AMapCoordinateConvert(original, .GPS))
            }.min {
                hypot(center.latitude - $0.1.latitude, center.longitude - $0.1.longitude)
                    < hypot(center.latitude - $1.1.latitude, center.longitude - $1.1.longitude)
            }
            var latitudeOffset = 0.0, longitudeOffset = 0.0
            if let (original, converted) = closest,
               hypot(center.latitude - converted.latitude, center.longitude - converted.longitude) < 0.25 {
                latitudeOffset = original.latitude - converted.latitude
                longitudeOffset = original.longitude - converted.longitude
            }
            parent.onViewport(AlbumViewport(center: CLLocationCoordinate2D(
                latitude: center.latitude + latitudeOffset, longitude: center.longitude + longitudeOffset),
                latitudeSpan: region.span.latitudeDelta, longitudeSpan: region.span.longitudeDelta))
        }

        private typealias CoordinateDistance = (coordinate: CLLocationCoordinate2D, distance: CGFloat)
    }
}
#endif

struct AlbumViewport {
    let center: CLLocationCoordinate2D
    let latitudeSpan: Double
    let longitudeSpan: Double

    func contains(_ coordinate: CLLocationCoordinate2D) -> Bool {
        let difference = abs(coordinate.longitude - center.longitude).truncatingRemainder(dividingBy: 360)
        return abs(coordinate.latitude - center.latitude) <= latitudeSpan / 2
            && min(difference, 360 - difference) <= longitudeSpan / 2
    }
}

struct LocalMap: View {
    let photos: [AlbumPhoto]
    let active: AlbumPhoto?
    let onSelect: (CLLocationCoordinate2D) -> Void

    var body: some View {
        GeometryReader { proxy in
            let points = photos.compactMap(\.coordinate)
            let center = active?.coordinate ?? points.first
            let span = center == nil ? 155.0 : 22.0
            ZStack {
                Color(red: 0.86, green: 0.93, blue: 0.95)
                if let world = WorldOutline.shared {
                    Canvas { context, size in
                        for polygon in world {
                            let ring = polygon.first ?? []
                            var path = Path()
                            for (index, coordinate) in ring.enumerated() where coordinate.count >= 2 {
                                let point = project(latitude: coordinate[1], longitude: coordinate[0], center: center, span: span, size: size)
                                if index == 0 { path.move(to: point) } else { path.addLine(to: point) }
                            }
                            path.closeSubpath()
                            context.fill(path, with: .color(Color(red: 0.90, green: 0.93, blue: 0.84)))
                            context.stroke(path, with: .color(.gray.opacity(0.35)), lineWidth: 0.4)
                        }
                    }
                }
                ForEach(Array(photos.filter { $0.coordinate != nil }.prefix(120).enumerated()), id: \.element.id) { _, photo in
                    if let coordinate = photo.coordinate {
                        Button { onSelect(coordinate) } label: {
                            Circle().fill(RadialGradient(colors: [.pink.opacity(0.85), .yellow.opacity(0.6), .purple.opacity(0.34), .clear],
                                                         center: .center, startRadius: 1, endRadius: 9))
                                .frame(width: 24, height: 24)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("查看附近照片")
                        .position(project(latitude: coordinate.latitude, longitude: coordinate.longitude, center: center, span: span, size: proxy.size))
                    }
                }
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Text("Natural Earth").font(.caption2).padding(4).background(.regularMaterial)
                    }
                }
            }
            .clipped()
        }
    }

    private func project(latitude: Double, longitude: Double, center: CLLocationCoordinate2D?, span: Double, size: CGSize) -> CGPoint {
        let longitudeOffset = longitude - (center?.longitude ?? 0)
        let latitudeOffset = latitude - (center?.latitude ?? 15)
        return CGPoint(x: size.width * (0.5 + longitudeOffset / (2 * span)),
                       y: size.height * (0.5 - latitudeOffset / span))
    }
}

private enum WorldOutline {
    static let shared: [[[[Double]]]]? = {
        guard let url = Bundle.main.url(forResource: "world-countries", withExtension: "geojson", subdirectory: "AlbumResources"),
              let data = try? Data(contentsOf: url),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let features = root["features"] as? [[String: Any]] else { return nil }
        return features.flatMap { feature -> [[[[Double]]]] in
            guard let geometry = feature["geometry"] as? [String: Any] else { return [] }
            if let polygons = geometry["coordinates"] as? [[[[Double]]]] { return polygons }
            if let one = geometry["coordinates"] as? [[[Double]]] { return [one] }
            return []
        }
    }()
}
