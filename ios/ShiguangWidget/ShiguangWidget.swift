import AppIntents
import CoreLocation
import Foundation
@preconcurrency import Photos
import SwiftUI
import UIKit
import WidgetKit

private enum WidgetPhotoSource {
    static var access: PHAuthorizationStatus { PHPhotoLibrary.authorizationStatus(for: .readWrite) }
    static var allowed: Bool { access == .authorized || access == .limited }

    static func identifier(_ collection: PHAssetCollection) -> String {
        "a-" + Data(collection.localIdentifier.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func options() -> PHFetchOptions {
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        return options
    }

    static func assets(albumID: String) -> PHFetchResult<PHAsset>? {
        guard allowed else { return nil }
        if albumID == "all" { return PHAsset.fetchAssets(with: options()) }
        guard albumID.hasPrefix("a-") else { return nil }
        var base = String(albumID.dropFirst(2)).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base.count % 4 != 0 { base += "=" }
        guard let data = Data(base64Encoded: base), let id = String(data: data, encoding: .utf8),
              let album = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject,
              album.assetCollectionSubtype != .smartAlbumAllHidden else { return nil }
        return PHAsset.fetchAssets(in: album, options: options())
    }

    static func sharedCatalog() -> MobileWidgetCatalog? {
        guard allowed, let catalog = MobileWidgetStore.catalog(), catalog.partial == (access == .limited),
              Date().timeIntervalSince(catalog.created) < 3600 else { return nil }
        return catalog
    }

    static func albums() -> [MobileWidgetAlbum] {
        if let shared = sharedCatalog() { return shared.albums }
        guard let all = assets(albumID: "all") else { return [] }
        var years = Set<Int>()
        all.enumerateObjects { asset, _, _ in
            if let date = asset.creationDate ?? asset.modificationDate { years.insert(Calendar.current.component(.year, from: date)) }
        }
        var albums = [MobileWidgetAlbum(id: "all", name: "所有照片", count: all.count, years: years.sorted())]
        for type in [PHAssetCollectionType.album, .smartAlbum] {
            PHAssetCollection.fetchAssetCollections(with: type, subtype: .any, options: nil).enumerateObjects { collection, _, _ in
                guard collection.assetCollectionSubtype != .smartAlbumUserLibrary,
                      collection.assetCollectionSubtype != .smartAlbumAllHidden else { return }
                let count = PHAsset.fetchAssets(in: collection, options: options()).count
                if count > 0 {
                    albums.append(MobileWidgetAlbum(id: identifier(collection), name: collection.localizedTitle ?? "相册",
                                                   count: count, years: []))
                }
            }
        }
        return albums
    }

    static func forEachRow(album: MobileWidgetAlbum, range: DateInterval?, _ visit: @escaping (MobileWidgetRow) -> Void) -> Bool {
        if let shared = sharedCatalog(), let stored = shared.albums.first(where: { $0.id == album.id }) {
            var years = stored.years
            if let range {
                let from = MobileWidgetStore.year(range.start), to = MobileWidgetStore.year(range.end)
                years = years.filter { (from...to).contains($0) }
            }
            for year in years {
                guard let rows = MobileWidgetStore.rows(stored, year: year, generation: shared.generation) else { return false }
                for row in rows { visit(row) }
            }
            return true
        }
        guard let photos = assets(albumID: album.id) else { return false }
        // The extension shares the containing app's photo privacy control.
        // This fallback only runs with existing authorization and never asks for it.
        photos.enumerateObjects { asset, _, stop in
            guard allowed else { stop.pointee = true; return }
            guard let date = asset.creationDate ?? asset.modificationDate,
                  range == nil || (date >= range!.start && date < range!.end) else { return }
            let coordinate = asset.location?.coordinate
            visit(MobileWidgetRow(date: date, latitude: coordinate?.latitude, longitude: coordinate?.longitude))
        }
        return allowed
    }

    static func places() -> [MobileWidgetPlace] {
        guard allowed else { return [] }
        if let shared = sharedCatalog(), !shared.places.isEmpty { return shared.places }
        return WidgetCityChoices.places()
    }
}

private enum WidgetCityChoices {
    private struct City {
        let name: String
        let region: String
        let latitude: Double
        let longitude: Double
    }

    private struct Area {
        let name: String
        let level: String
        var coordinates: [(Double, Double)] = []
    }

    private static func cell(_ lat: Double, _ lng: Double) -> Int {
        min(89, max(0, Int(floor((lat + 90) / 2)))) * 180
            + min(179, max(0, Int(floor((MobileWidgetBounds.wrap(lng) + 180) / 2))))
    }

    static func places() -> [MobileWidgetPlace] {
        guard let photos = WidgetPhotoSource.assets(albumID: "all"),
              let url = Bundle.main.url(forResource: "widget-cities", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[Any]] else { return [] }
        var cells: [Int: [City]] = [:]
        for row in rows {
            guard row.count == 4, let name = row[0] as? String, let region = row[1] as? String,
                  let lat = row[2] as? Double, let lng = row[3] as? Double else { continue }
            cells[cell(lat, lng), default: []].append(City(name: name, region: region, latitude: lat, longitude: lng))
        }
        var areas: [String: Area] = [:]
        var cache: [String: City] = [:]
        var missing = Set<String>()
        func nearest(_ lat: Double, _ lng: Double) -> City? {
            let key = "\(Int((lat * 20).rounded())):\(Int((lng * 20).rounded()))"
            if let city = cache[key] { return city }
            if missing.contains(key) { return nil }
            let id = cell(lat, lng), row = id / 180, column = id % 180
            let columns = min(90, max(1, Int(ceil(1 / max(0.012, cos(lat * .pi / 180))))))
            let point = CLLocation(latitude: lat, longitude: lng)
            var best: City?, distance = 75_000.0
            for y in max(0, row - 1)...min(89, row + 1) {
                for dx in -columns...columns {
                    for city in cells[y * 180 + (column + dx + 180) % 180] ?? [] {
                        let candidate = point.distance(from: CLLocation(latitude: city.latitude, longitude: city.longitude))
                        if candidate < distance { best = city; distance = candidate }
                    }
                }
            }
            if let best { cache[key] = best } else { missing.insert(key) }
            return best
        }
        photos.enumerateObjects { asset, _, stop in
            guard WidgetPhotoSource.allowed else { stop.pointee = true; return }
            guard let coordinate = asset.location?.coordinate, CLLocationCoordinate2DIsValid(coordinate),
                  let city = nearest(coordinate.latitude, coordinate.longitude) else { return }
            let lat = (coordinate.latitude * 200).rounded() / 200, lng = (coordinate.longitude * 200).rounded() / 200
            let cityKey = "city:" + city.name + ":" + city.region, regionKey = "region:" + city.region
            areas[cityKey, default: Area(name: city.name, level: "city")].coordinates.append((lat, lng))
            areas[regionKey, default: Area(name: city.region, level: "region")].coordinates.append((lat, lng))
        }
        guard WidgetPhotoSource.allowed else { return [] }
        return areas.compactMap { id, area in
            guard let bounds = MobileWidgetBounds.fitting(area.coordinates), id.count <= 256 else { return nil }
            return MobileWidgetPlace(id: id, name: area.name, level: area.level, count: area.coordinates.count, bounds: bounds)
        }.sorted { $0.count > $1.count }.prefix(100).map { $0 }
    }
}

struct WidgetAlbumChoice: AppEntity {
    let id: String
    let name: String
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "相册")
    static let defaultQuery = WidgetAlbumQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct WidgetAlbumQuery: EntityQuery {
    func suggestedEntities() async throws -> [WidgetAlbumChoice] {
        WidgetPhotoSource.albums().map { WidgetAlbumChoice(id: $0.id, name: $0.name) }
    }
    func entities(for identifiers: [String]) async throws -> [WidgetAlbumChoice] {
        let albums = try await suggestedEntities()
        return identifiers.map { id in albums.first(where: { $0.id == id }) ?? WidgetAlbumChoice(id: id, name: "相册已不可用") }
    }
}

struct WidgetPeriodChoice: AppEntity {
    let id: String
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "时间范围")
    static let defaultQuery = WidgetPeriodQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(MobileWidgetPeriod.name(id))") }
}

struct WidgetPeriodQuery: EntityQuery {
    func suggestedEntities() async throws -> [WidgetPeriodChoice] {
        let years = WidgetPhotoSource.albums().first(where: { $0.id == "all" })?.years ?? []
        return (["month", "year", "recent30", "all"] + years.reversed().map { "year:\($0)" })
            .filter(MobileWidgetPeriod.valid).map { WidgetPeriodChoice(id: $0) }
    }
    func entities(for identifiers: [String]) async throws -> [WidgetPeriodChoice] {
        identifiers.filter(MobileWidgetPeriod.valid).map { WidgetPeriodChoice(id: $0) }
    }
}

struct WidgetPlaceChoice: AppEntity {
    let id: String
    let name: String
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "地区")
    static let defaultQuery = WidgetPlaceQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct WidgetPlaceQuery: EntityQuery {
    func suggestedEntities() async throws -> [WidgetPlaceChoice] {
        [WidgetPlaceChoice(id: "all", name: "所有地区")] + WidgetPhotoSource.places().map { WidgetPlaceChoice(id: $0.id, name: $0.name) }
    }
    func entities(for identifiers: [String]) async throws -> [WidgetPlaceChoice] {
        let places = try await suggestedEntities()
        return identifiers.map { id in places.first(where: { $0.id == id }) ?? WidgetPlaceChoice(id: id, name: "地区已不可用") }
    }
}

enum WidgetDisplayMode: String, AppEnum {
    case heat, route, both
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "地图显示")
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .heat: "热力图", .route: "足迹路线", .both: "热力图与足迹"
    ]
}

enum WidgetViewport: String, AppEnum {
    case automatic, area, china, world
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "地图范围")
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .automatic: "自动适配", .area: "选定地区", .china: "中国全景", .world: "世界全景"
    ]
}

enum WidgetZoom: String, AppEnum {
    case wide, standard, near, detail, closest
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "地图缩放")
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .wide: "0.6×", .standard: "1×", .near: "1.6×", .detail: "2.2×", .closest: "3×"
    ]
    var scale: Double {
        switch self {
        case .wide: return 0.6
        case .standard: return 1
        case .near: return 1.6
        case .detail: return 2.2
        case .closest: return 3
        }
    }
}

struct PhotoMapConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "拾光足迹地图"
    static let description = IntentDescription("按相册、拍摄时间和地区显示照片足迹。")
    @Parameter(title: "相册") var album: WidgetAlbumChoice?
    @Parameter(title: "时间范围") var period: WidgetPeriodChoice?
    @Parameter(title: "地区") var place: WidgetPlaceChoice?
    @Parameter(title: "地图显示", default: .both) var mode: WidgetDisplayMode
    @Parameter(title: "地图范围", default: .automatic) var viewport: WidgetViewport
    @Parameter(title: "缩放", default: .standard) var zoom: WidgetZoom
}

struct RefreshPhotoWidget: AppIntent {
    static let title: LocalizedStringResource = "刷新拾光足迹小组件"
    static let openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        WidgetCenter.shared.reloadTimelines(ofKind: MobileWidgetStore.kind)
        return .result()
    }
}

private struct WidgetMapPoint {
    let lat: Double
    let lng: Double
    let hour: Int64
    let weight: Int
}

private struct WidgetPhotoSummary: TimelineEntry {
    let date: Date
    let period: String
    let mode: WidgetDisplayMode
    let albumID: String
    let albumName: String
    let placeID: String?
    let placeName: String?
    let area: MobileWidgetBounds?
    let view: MobileWidgetBounds
    let total: Int
    let located: Int
    let heat: [WidgetMapPoint]
    let route: [WidgetMapPoint]
    let message: String?
    let invalidPlace: Bool

    func link(autoplay: Bool) -> URL {
        MobileWidgetOpen(period: period, mode: mode.rawValue, albumId: albumID, placeId: placeID,
            placeName: placeName, bounds: area, viewBounds: view, autoplay: autoplay,
            invalidPlace: invalidPlace ? true : nil).url
    }
}

private struct WidgetSummaryBuilder {
    private struct HeatCell: Hashable {
        let latitude: Int
        let longitude: Int
    }

    static func build(_ configuration: PhotoMapConfiguration, date: Date) -> WidgetPhotoSummary {
        let period = configuration.period?.id ?? "month", albumID = configuration.album?.id ?? "all"
        let album = WidgetPhotoSource.albums().first(where: { $0.id == albumID })
        let placeID = configuration.place?.id
        let place = placeID == nil || placeID == "all" ? nil : WidgetPhotoSource.places().first(where: { $0.id == placeID })
        let invalidPlace = placeID != nil && placeID != "all" && place == nil
        let range = MobileWidgetPeriod.range(period, now: date)
        var total = 0, located = 0, route: [WidgetMapPoint] = []
        var heat: [HeatCell: WidgetMapPoint] = [:]
        var heatScale = 1, routeStride = 1, ordinal = 0
        var finalPoint: WidgetMapPoint?
        func key(lat: Double, lng: Double) -> HeatCell {
            HeatCell(latitude: Int(floor((lat + 90) * 200 / Double(heatScale))),
                     longitude: Int(floor((lng + 180) * 200 / Double(heatScale))))
        }
        func addHeat(_ point: WidgetMapPoint, to target: inout [HeatCell: WidgetMapPoint]) {
            let id = key(lat: point.lat, lng: point.lng)
            if let first = target[id] {
                target[id] = WidgetMapPoint(lat: first.lat, lng: first.lng, hour: max(first.hour, point.hour), weight: first.weight + point.weight)
            } else { target[id] = point }
        }
        var success = false
        if let album, !invalidPlace {
            success = WidgetPhotoSource.forEachRow(album: album, range: range) { row in
                if let range, row.date.addingTimeInterval(3600) <= range.start || row.date >= range.end { return }
                if place == nil { total += row.weight }
                guard let (lat, lng) = row.coordinate, place?.bounds.contains(lat, lng) ?? true else { return }
                if place != nil { total += row.weight }
                located += row.weight
                let point = WidgetMapPoint(lat: lat, lng: lng, hour: row.hour, weight: row.weight)
                finalPoint = point
                if ordinal % routeStride == 0 { route.append(point) }
                ordinal += 1
                if route.count >= 1600 {
                    route = route.enumerated().compactMap { $0.offset % 2 == 0 ? $0.element : nil }
                    routeStride *= 2
                }
                addHeat(point, to: &heat)
                if heat.count >= 1600 {
                    heatScale *= 2
                    var compact: [HeatCell: WidgetMapPoint] = [:]
                    for point in heat.values { addHeat(point, to: &compact) }
                    heat = compact
                }
            }
        }
        if let finalPoint, ordinal > 0, (ordinal - 1) % routeStride != 0 { route.append(finalPoint) }
        route.sort { $0.hour < $1.hour }
        let heatPoints = Array(heat.values)
        let fitted = MobileWidgetBounds.fitting(heatPoints.map { ($0.lat, $0.lng) })
        let bounds: MobileWidgetBounds
        switch configuration.viewport {
        case .automatic: bounds = fitted ?? place?.bounds ?? .world
        case .area: bounds = place?.bounds ?? fitted ?? .world
        case .china: bounds = .china
        case .world: bounds = .world
        }
        let message: String? = !WidgetPhotoSource.allowed ? "打开拾光授权相册"
            : album == nil ? "相册已不可用" : invalidPlace ? "请重新选择地区"
            : !success ? "打开拾光刷新位置" : located == 0 ? "此范围暂无足迹" : nil
        return WidgetPhotoSummary(date: date, period: period, mode: configuration.mode, albumID: albumID,
            albumName: album?.name ?? "拾光", placeID: placeID, placeName: place?.name,
            area: place?.bounds, view: bounds.scaled(configuration.zoom.scale), total: success ? total : 0,
            located: success ? located : 0, heat: success ? heatPoints : [], route: success ? route : [],
            message: message, invalidPlace: invalidPlace)
    }

    static func placeholder(date: Date) -> WidgetPhotoSummary {
        let points = [(31.23, 121.47), (30.27, 120.16), (30.66, 104.06), (34.34, 108.94), (39.90, 116.40)]
            .enumerated().map { WidgetMapPoint(lat: $0.element.0, lng: $0.element.1, hour: Int64($0.offset * 36), weight: 2 + $0.offset * 2) }
        return WidgetPhotoSummary(date: date, period: "month", mode: .both, albumID: "all", albumName: "所有照片",
            placeID: nil, placeName: nil, area: nil, view: .china, total: 36, located: 24,
            heat: points, route: points, message: nil, invalidPlace: false)
    }
}

private struct PhotoMapTimeline: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> WidgetPhotoSummary { WidgetSummaryBuilder.placeholder(date: Date()) }
    func snapshot(for configuration: PhotoMapConfiguration, in context: Context) async -> WidgetPhotoSummary {
        context.isPreview ? placeholder(in: context) : WidgetSummaryBuilder.build(configuration, date: Date())
    }
    func timeline(for configuration: PhotoMapConfiguration, in context: Context) async -> Timeline<WidgetPhotoSummary> {
        let now = Date()
        return Timeline(entries: [WidgetSummaryBuilder.build(configuration, date: now)],
            policy: .after(now.addingTimeInterval(30 * 60)))
    }
}

private struct WidgetMapProjection {
    let centerLng: Double
    let centerY: Double
    let scale: Double
    let size: CGSize

    init(bounds: MobileWidgetBounds, size: CGSize) {
        centerLng = bounds.longitude
        let low = Self.mercator(bounds.south), high = Self.mercator(bounds.north)
        centerY = (low + high) / 2
        scale = min(Double(size.width) / max(0.02, bounds.longitudeSpan),
                    Double(size.height) / max(0.02, high - low))
        self.size = size
    }

    static func mercator(_ lat: Double) -> Double {
        log(tan(.pi / 4 + max(-85, min(85, lat)) * .pi / 360)) * 180 / .pi
    }

    func point(lat: Double, lng: Double) -> CGPoint {
        pointUnwrapped(lat: lat, lng: centerLng + MobileWidgetBounds.wrap(lng - centerLng))
    }

    func pointUnwrapped(lat: Double, lng: Double) -> CGPoint {
        CGPoint(x: size.width / 2 + (lng - centerLng) * scale,
                y: size.height / 2 - (Self.mercator(lat) - centerY) * scale)
    }
}

private enum WidgetWorld {
    static let rings: [[[Double]]] = {
        guard let url = Bundle.main.url(forResource: "widget-world", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let rings = try? JSONDecoder().decode([[[Double]]].self, from: data) else { return [] }
        return rings
    }()
}

private struct WidgetMapCanvas: View {
    let summary: WidgetPhotoSummary
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Canvas { context, size in
            let dark = colorScheme == .dark
            let projection = WidgetMapProjection(bounds: summary.view, size: size)
            let rect = CGRect(origin: .zero, size: size)
            let water = dark ? Color(red: 0.11, green: 0.22, blue: 0.29) : Color(red: 0.79, green: 0.88, blue: 0.91)
            let land = dark ? Color(red: 0.16, green: 0.25, blue: 0.27) : Color(red: 0.91, green: 0.93, blue: 0.88)
            let border = dark ? Color(red: 0.29, green: 0.38, blue: 0.41) : Color(red: 0.70, green: 0.79, blue: 0.77)
            context.fill(Path(rect), with: .color(water))
            for ring in WidgetWorld.rings {
                guard let first = ring.first, first.count == 2 else { continue }
                var previous = projection.centerLng + MobileWidgetBounds.wrap(first[1] - projection.centerLng)
                var points = [(first[0], previous)]
                for pair in ring.dropFirst() where pair.count == 2 {
                    previous += MobileWidgetBounds.wrap(pair[1] - previous)
                    points.append((pair[0], previous))
                }
                for offset in [-360.0, 0, 360.0] {
                    var path = Path()
                    path.addLines(points.map { projection.pointUnwrapped(lat: $0.0, lng: $0.1 + offset) })
                    guard path.boundingRect.intersects(rect.insetBy(dx: -1, dy: -1)) else { continue }
                    path.closeSubpath()
                    context.fill(path, with: .color(land))
                    context.stroke(path, with: .color(border), lineWidth: 0.55)
                }
            }
            if summary.mode != .route {
                for point in summary.heat {
                    let position = projection.point(lat: point.lat, lng: point.lng)
                    let radius = min(20.0, 6 + log(Double(max(1, point.weight))) * 3)
                    guard rect.insetBy(dx: -radius, dy: -radius).contains(position) else { continue }
                    let gradient = Gradient(stops: [
                        .init(color: Color.pink.opacity(0.82), location: 0),
                        .init(color: Color.orange.opacity(0.54), location: 0.34),
                        .init(color: Color.cyan.opacity(0.26), location: 0.68),
                        .init(color: .clear, location: 1),
                    ])
                    context.fill(Path(ellipseIn: CGRect(x: position.x - radius, y: position.y - radius,
                        width: radius * 2, height: radius * 2)),
                        with: .radialGradient(gradient, center: position, startRadius: 0, endRadius: radius))
                }
            }
            if summary.mode != .heat {
                var track = Path(), transfers = Path()
                for (from, to) in zip(summary.route, summary.route.dropFirst()) {
                    let a = projection.point(lat: from.lat, lng: from.lng), b = projection.point(lat: to.lat, lng: to.lng)
                    guard abs(a.x - b.x) <= projection.scale * 180 else { continue }
                    let distance = CLLocation(latitude: from.lat, longitude: from.lng)
                        .distance(from: CLLocation(latitude: to.lat, longitude: to.lng))
                    if distance > 50_000 || (distance > 15_000 && to.hour - from.hour > 12) {
                        transfers.move(to: a); transfers.addLine(to: b)
                    } else { track.move(to: a); track.addLine(to: b) }
                }
                let route = dark ? Color(red: 0.72, green: 0.93, blue: 0.81) : Color(red: 0.16, green: 0.43, blue: 0.35)
                context.stroke(track, with: .color(dark ? .black.opacity(0.5) : .white.opacity(0.7)),
                               style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
                context.stroke(track, with: .color(route), style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                context.stroke(transfers, with: .color(route.opacity(0.7)), style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
                if let point = summary.route.last {
                    let last = projection.point(lat: point.lat, lng: point.lng)
                    context.fill(Path(ellipseIn: CGRect(x: last.x - 3.5, y: last.y - 3.5, width: 7, height: 7)), with: .color(.white))
                    context.fill(Path(ellipseIn: CGRect(x: last.x - 2.5, y: last.y - 2.5, width: 5, height: 5)), with: .color(route))
                }
            }
        }
    }
}

private struct PhotoMapWidgetView: View {
    let entry: WidgetPhotoSummary
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    private var small: Bool { family == .systemSmall }
    private var chrome: Color { colorScheme == .dark ? .black.opacity(0.76) : .white.opacity(0.89) }

    var body: some View {
        ZStack {
            WidgetMapCanvas(summary: entry).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 6) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("拾光 · " + MobileWidgetPeriod.name(entry.period)).font(.system(size: small ? 12 : 14, weight: .bold))
                        Text(entry.placeName ?? entry.albumName).font(.system(size: 10, weight: .medium)).lineLimit(1)
                    }
                    Spacer(minLength: 6)
                    Button(intent: RefreshPhotoWidget()) { Image(systemName: "arrow.clockwise").font(.system(size: 13, weight: .semibold)) }
                        .buttonStyle(.plain).accessibilityLabel("刷新足迹小组件")
                }
                .padding(9)
                .background(chrome, in: RoundedRectangle(cornerRadius: 12))
                Spacer(minLength: 6)
                if let message = entry.message {
                    Text(message).font(.system(size: 12, weight: .semibold)).padding(8)
                        .frame(maxWidth: .infinity)
                        .background(chrome, in: RoundedRectangle(cornerRadius: 10))
                } else {
                    HStack(alignment: .center, spacing: 6) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(entry.located) 个足迹").font(.system(size: small ? 13 : 16, weight: .bold)).monospacedDigit()
                            Text("共 \(entry.total) 张照片").font(.system(size: 10, weight: .medium))
                        }
                        Spacer(minLength: 2)
                        if entry.mode != .heat && entry.route.count > 1 {
                            Link(destination: entry.link(autoplay: true)) {
                                Image(systemName: "play.circle.fill").font(.system(size: small ? 25 : 30))
                                    .foregroundStyle(colorScheme == .dark ? Color.mint : Color(red: 0.16, green: 0.43, blue: 0.35))
                            }.accessibilityLabel("在拾光播放足迹")
                        } else {
                            Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .semibold))
                        }
                    }
                    .padding(9).background(chrome, in: RoundedRectangle(cornerRadius: 12))
                }
                HStack {
                    Spacer()
                    Text("Natural Earth").font(.system(size: 6, weight: .medium)).padding(.trailing, 3)
                }
            }
            .padding(7)
        }
        .foregroundStyle(colorScheme == .dark ? Color.white : Color(red: 0.13, green: 0.25, blue: 0.23))
        .privacySensitive()
        .widgetURL(entry.link(autoplay: false))
        .containerBackground(for: .widget) { Color(red: 0.79, green: 0.88, blue: 0.91) }
    }
}

struct ShiguangWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: MobileWidgetStore.kind, intent: PhotoMapConfiguration.self, provider: PhotoMapTimeline()) { entry in
            PhotoMapWidgetView(entry: entry)
        }
        .configurationDisplayName("拾光足迹地图")
        .description("在桌面重温照片热力图和旅行足迹。")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

private enum MemoryCardSourceOption: String, AppEnum {
    case all, recent30, onThisDay
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "推荐范围"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .all: "全部回忆随机推荐",
        .recent30: "近 30 天照片",
        .onThisDay: "历年今日",
    ]
}

struct MemoryCardConfiguration: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "拾光回忆卡片设置"
    static var description = IntentDescription("选择拍立得回忆卡片的照片范围与显示内容。")

    @Parameter(title: "推荐范围", default: .all) var source: MemoryCardSourceOption
    @Parameter(title: "显示古诗词", default: true) var showPoem: Bool
    @Parameter(title: "显示日期与季节", default: true) var showMeta: Bool
    @Parameter(title: "隐私朦胧模式", default: false) var privacyBlur: Bool
}

struct ShuffleMemoryCardIntent: AppIntent {
    static var title: LocalizedStringResource = "换一张回忆卡片"
    static var description = IntentDescription("在桌面立刻随机切换下一张回忆照片。")
    func perform() async throws -> some IntentResult {
        let defaults = UserDefaults.standard
        let next = defaults.integer(forKey: "shiguang_card_widget_seed") + 1 + Int(Date().timeIntervalSince1970) % 7
        defaults.set(next, forKey: "shiguang_card_widget_seed")
        WidgetCenter.shared.reloadTimelines(ofKind: "ShiguangMemoryCardWidget")
        return .result()
    }
}

private struct MemoryCardEntry: TimelineEntry {
    let date: Date
    let image: UIImage?
    let secondary: UIImage?
    let takenAt: Date?
    let poem: String
    let poet: String
    let season: String
    let sourceLabel: String
    let showPoem: Bool
    let showMeta: Bool
    let privacyBlur: Bool
    let message: String?

    var openURL: URL {
        URL(string: "shiguang://widget?view=cards")!
    }
}

private enum MemoryCardPoetry {
    static let spring = [
        ("春风十里扬州路，卷上珠帘总不如。", "杜牧"),
        ("人面不知何处去，桃花依旧笑春风。", "崔护"),
        ("最是一年春好处，绝胜烟柳满皇都。", "韩愈"),
        ("沾衣欲湿杏花雨，吹面不寒杨柳风。", "志南"),
    ]
    static let summer = [
        ("接天莲叶无穷碧，映日荷花别样红。", "杨万里"),
        ("绿树阴浓夏日长，楼台倒影入池塘。", "高骈"),
        ("明月别枝惊鹊，清风半夜鸣蝉。", "辛弃疾"),
    ]
    static let autumn = [
        ("空山新雨后，天气晚来秋。", "王维"),
        ("停车坐爱枫林晚，霜叶红于二月花。", "杜牧"),
        ("一年好景君须记，最是橙黄橘绿时。", "苏轼"),
    ]
    static let winter = [
        ("晚来天欲雪，能饮一杯无。", "白居易"),
        ("忽如一夜春风来，千树万树梨花开。", "岑参"),
        ("墙角数枝梅，凌寒独自开。", "王安石"),
    ]

    static func pick(date: Date?, seed: Int) -> (poem: String, poet: String, season: String) {
        let target = date ?? Date()
        let month = Calendar.current.component(.month, from: target)
        let day = Calendar.current.ordinality(of: .day, in: .year, for: target) ?? 1
        let (pool, season): ([(String, String)], String)
        switch month {
        case 3...5: (pool, season) = (spring, "春")
        case 6...8: (pool, season) = (summer, "夏")
        case 9...11: (pool, season) = (autumn, "秋")
        default: (pool, season) = (winter, "冬")
        }
        let chosen = pool[abs(seed + day) % pool.count]
        return (chosen.0, chosen.1, season)
    }
}

private struct MemoryCardTimeline: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> MemoryCardEntry {
        MemoryCardEntry(date: .now, image: nil, secondary: nil, takenAt: .now,
                        poem: "一年好景君须记，最是橙黄橘绿时。", poet: "苏轼", season: "秋",
                        sourceLabel: "拾光 · 回忆", showPoem: true, showMeta: true, privacyBlur: false, message: nil)
    }

    func snapshot(for configuration: MemoryCardConfiguration, in context: Context) async -> MemoryCardEntry {
        buildEntry(for: configuration, preview: context.isPreview)
    }

    func timeline(for configuration: MemoryCardConfiguration, in context: Context) async -> Timeline<MemoryCardEntry> {
        let entry = buildEntry(for: configuration, preview: context.isPreview)
        let refresh = Calendar.current.date(byAdding: .hour, value: 2, to: .now) ?? .now.addingTimeInterval(7200)
        return Timeline(entries: [entry], policy: .after(refresh))
    }

    private func loadThumbnail(for asset: PHAsset, targetSize: CGSize) -> UIImage? {
        let options = PHImageRequestOptions()
        options.isSynchronous = true
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = false
        var loaded: UIImage?
        PHImageManager.default().requestImage(for: asset, targetSize: targetSize, contentMode: .aspectFill, options: options) { img, _ in
            loaded = img
        }
        return loaded
    }

    private func buildEntry(for cfg: MemoryCardConfiguration, preview: Bool) -> MemoryCardEntry {
        let seed = max(1, UserDefaults.standard.integer(forKey: "shiguang_card_widget_seed"))
        let sourceLabel = cfg.source == .onThisDay ? "历年今日" : "拾光 · 回忆"
        guard WidgetPhotoSource.allowed, let fetched = WidgetPhotoSource.assets(albumID: "all"), fetched.count > 0 else {
            let p = MemoryCardPoetry.pick(date: nil, seed: seed)
            return MemoryCardEntry(date: .now, image: nil, secondary: nil, takenAt: nil,
                                   poem: p.poem, poet: p.poet, season: p.season, sourceLabel: sourceLabel,
                                   showPoem: cfg.showPoem, showMeta: cfg.showMeta, privacyBlur: cfg.privacyBlur,
                                   message: preview ? nil : "打开拾光并授权相册即可展示回忆卡片")
        }
        let now = Date()
        let cutoff = now.addingTimeInterval(-30 * 86400)
        let cal = Calendar.current
        let todayM = cal.component(.month, from: now), todayD = cal.component(.day, from: now)
        var indices: [Int] = []
        let total = fetched.count
        let strideStep = max(1, total / 180)
        var i = 0
        while i < total {
            let asset = fetched.object(at: i)
            let taken = asset.creationDate ?? asset.modificationDate
            if cfg.source == .recent30 {
                if let taken, taken >= cutoff { indices.append(i) }
            } else if cfg.source == .onThisDay {
                if let taken, cal.component(.month, from: taken) == todayM, cal.component(.day, from: taken) == todayD {
                    indices.append(i)
                }
            } else {
                indices.append(i)
            }
            i += strideStep
        }
        if indices.isEmpty { indices = [max(0, total - 1)] }
        let pickSlot = abs(seed &* 2654435761) % indices.count
        let primaryAsset = fetched.object(at: indices[pickSlot])
        let secondAsset = indices.count > 1 ? fetched.object(at: indices[(pickSlot + 1) % indices.count]) : nil
        let target = cfg.privacyBlur ? CGSize(width: 48, height: 48) : CGSize(width: 520, height: 520)
        let img = loadThumbnail(for: primaryAsset, targetSize: target)
        let img2 = secondAsset.flatMap { loadThumbnail(for: $0, targetSize: CGSize(width: 240, height: 240)) }
        let taken = primaryAsset.creationDate ?? primaryAsset.modificationDate
        let p = MemoryCardPoetry.pick(date: taken, seed: seed)
        return MemoryCardEntry(date: .now, image: img, secondary: img2, takenAt: taken,
                               poem: p.poem, poet: p.poet, season: p.season, sourceLabel: sourceLabel,
                               showPoem: cfg.showPoem, showMeta: cfg.showMeta, privacyBlur: cfg.privacyBlur, message: nil)
    }
}

private struct MemoryCardWidgetView: View {
    let entry: MemoryCardEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme

    private var dateText: String {
        guard let taken = entry.takenAt else { return "拾光回忆" }
        let f = DateFormatter()
        f.dateFormat = "yyyy.MM.dd"
        return f.string(from: taken)
    }

    private var paperBg: LinearGradient {
        LinearGradient(
            colors: colorScheme == .dark
                ? [Color(red: 0.11, green: 0.15, blue: 0.14), Color(red: 0.08, green: 0.11, blue: 0.10)]
                : [Color(red: 0.97, green: 0.95, blue: 0.92), Color(red: 0.93, green: 0.90, blue: 0.84)],
            startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    private var accentColor: Color {
        colorScheme == .dark ? Color(red: 0.55, green: 0.78, blue: 0.68) : Color(red: 0.17, green: 0.39, blue: 0.31)
    }

    @ViewBuilder private func polaroid(_ image: UIImage?, width: CGFloat, height: CGFloat, angle: Double) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(colorScheme == .dark ? Color(red: 0.17, green: 0.21, blue: 0.19) : Color(red: 0.996, green: 0.988, blue: 0.968))
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.45 : 0.18), radius: 7, x: 0, y: 4)
            VStack(spacing: 0) {
                Group {
                    if let image {
                        Image(uiImage: image).resizable().scaledToFill()
                    } else {
                        Rectangle().fill(accentColor.opacity(0.18))
                            .overlay(Image(systemName: "photo.on.rectangle.angled").foregroundStyle(accentColor))
                    }
                }
                .frame(width: max(20, width - 10), height: max(20, height - 22))
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                .blur(radius: entry.privacyBlur ? 6 : 0)
                Spacer(minLength: 4)
            }
            .padding(.top, 5)
        }
        .frame(width: width, height: height)
        .rotationEffect(.degrees(angle))
    }

    private var formattedPoem: String {
        entry.poem
            .replacingOccurrences(of: "，", with: "，\n")
            .replacingOccurrences(of: "；", with: "；\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if let message = entry.message {
                VStack(spacing: 6) {
                    Text("拾光回忆卡片").font(.system(size: 14, weight: .bold))
                    Text(message).font(.system(size: 11)).multilineTextAlignment(.center).opacity(0.75)
                }
                .padding(14)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if family == .systemSmall {
                ZStack(alignment: .bottomLeading) {
                    if let img = entry.image {
                        Image(uiImage: img).resizable().scaledToFill()
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .clipped()
                            .blur(radius: entry.privacyBlur ? 8 : 0)
                    } else {
                        paperBg
                    }
                    LinearGradient(colors: [.clear, .black.opacity(0.68)], startPoint: .center, endPoint: .bottom)
                    if entry.showMeta {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(dateText).font(.system(size: 13, weight: .bold, design: .serif)).foregroundStyle(.white)
                            Text("\(entry.season) · \(entry.sourceLabel)").font(.system(size: 10)).foregroundStyle(.white.opacity(0.85))
                        }
                        .padding(11)
                    }
                }
            } else if family == .systemMedium {
                HStack(spacing: 14) {
                    polaroid(entry.image, width: 110, height: 128, angle: -2.2)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(entry.sourceLabel) · \(entry.season)").font(.system(size: 10, weight: .bold)).foregroundStyle(accentColor)
                        if entry.showPoem {
                            HStack(alignment: .top, spacing: 7) {
                                Capsule().fill(accentColor.opacity(0.45)).frame(width: 2)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(formattedPoem)
                                        .font(.system(size: 13, design: .serif))
                                        .lineSpacing(4)
                                        .lineLimit(3)
                                    Text("— \(entry.poet)").font(.system(size: 10)).opacity(0.62)
                                }
                            }
                            .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 4)
                        if entry.showMeta {
                            Text(dateText).font(.system(size: 11, weight: .semibold)).opacity(0.85)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(13)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    ZStack(alignment: .topLeading) {
                        if let secondary = entry.secondary {
                            polaroid(secondary, width: 126, height: 148, angle: 6.0)
                                .offset(x: 148, y: 24)
                        }
                        polaroid(entry.image, width: 168, height: 196, angle: -2.0)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if entry.showPoem {
                        Text(formattedPoem)
                            .font(.system(size: 14, design: .serif))
                            .lineSpacing(4)
                            .lineLimit(2)
                        Text("— \(entry.poet)").font(.system(size: 10)).opacity(0.62)
                    }
                    Spacer(minLength: 2)
                    if entry.showMeta {
                        Text("\(dateText) · \(entry.season) · \(entry.sourceLabel)")
                            .font(.system(size: 11, weight: .semibold)).opacity(0.82)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            Button(intent: ShuffleMemoryCardIntent()) {
                Image(systemName: "arrow.triangle.2.circlepath")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(colorScheme == .dark ? .white : Color(red: 0.14, green: 0.27, blue: 0.22))
                    .frame(width: 26, height: 26)
                    .background((colorScheme == .dark ? Color.black.opacity(0.45) : Color.white.opacity(0.78)), in: Circle())
            }
            .buttonStyle(.plain)
            .padding(9)
            .accessibilityLabel("换一张回忆卡片")
        }
        .foregroundStyle(colorScheme == .dark ? Color.white : Color(red: 0.13, green: 0.21, blue: 0.18))
        .privacySensitive()
        .widgetURL(entry.openURL)
        .containerBackground(for: .widget) { paperBg }
    }
}

struct ShiguangMemoryCardWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "ShiguangMemoryCardWidget", intent: MemoryCardConfiguration.self, provider: MemoryCardTimeline()) { entry in
            MemoryCardWidgetView(entry: entry)
        }
        .configurationDisplayName("拾光回忆卡片")
        .description("拍立得风格精选旧照与古诗词，支持桌面一键换一张。")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

@main
struct ShiguangWidgetBundle: WidgetBundle {
    var body: some Widget {
        ShiguangMemoryCardWidget()
        ShiguangWidget()
    }
}
