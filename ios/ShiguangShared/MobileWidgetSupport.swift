import CoreLocation
import CryptoKit
import Foundation
@preconcurrency import Photos
import WidgetKit

struct MobileWidgetBounds: Codable, Hashable {
    let south: Double
    let west: Double
    let north: Double
    let east: Double

    static let china = Self(south: 18, west: 73, north: 54, east: 135)
    static let world = Self(south: -55, west: -180, north: 75, east: 180)

    var valid: Bool {
        [south, west, north, east].allSatisfy(\.isFinite) &&
        (-90...90).contains(south) && (-90...90).contains(north) && south <= north &&
        (-180...180).contains(west) && (-180...180).contains(east)
    }
    var longitudeSpan: Double { east >= west ? east - west : east + 360 - west }
    var latitude: Double { (south + north) / 2 }
    var longitude: Double { Self.wrap(west + longitudeSpan / 2) }

    static func wrap(_ value: Double) -> Double {
        let remainder = (value + 180).truncatingRemainder(dividingBy: 360)
        return (remainder < 0 ? remainder + 360 : remainder) - 180
    }

    func contains(_ lat: Double, _ lng: Double) -> Bool {
        guard lat >= south, lat <= north else { return false }
        if longitudeSpan >= 360 { return true }
        return east >= west ? lng >= west && lng <= east : lng >= west || lng <= east
    }

    func scaled(_ zoom: Double) -> Self {
        let factor = max(0.6, min(3, zoom))
        let latSpan = min(170, max(0.02, (north - south) / factor))
        let lngSpan = min(360, max(0.02, longitudeSpan / factor))
        return Self(south: max(-85, latitude - latSpan / 2), west: lngSpan >= 360 ? -180 : Self.wrap(longitude - lngSpan / 2),
                    north: min(85, latitude + latSpan / 2), east: lngSpan >= 360 ? 180 : Self.wrap(longitude + lngSpan / 2))
    }

    static func fitting(_ coordinates: [(Double, Double)]) -> Self? {
        guard !coordinates.isEmpty else { return nil }
        let latitudes = coordinates.map(\.0)
        let longitudes = coordinates.map { ($0.1 + 360).truncatingRemainder(dividingBy: 360) }.sorted()
        var gap = -1.0, start = longitudes[0]
        for index in longitudes.indices {
            let next = index + 1 < longitudes.count ? longitudes[index + 1] : longitudes[0] + 360
            if next - longitudes[index] > gap { gap = next - longitudes[index]; start = next }
        }
        let longitudeSpan = 360 - gap, south = latitudes.min()!, north = latitudes.max()!
        let latPad = max(0.025, (north - south) * 0.15), lngPad = max(0.025, longitudeSpan * 0.15)
        return Self(south: max(-85, min(85, south - latPad)),
                    west: longitudeSpan + lngPad * 2 >= 360 ? -180 : wrap(start - lngPad),
                    north: max(-85, min(85, north + latPad)),
                    east: longitudeSpan + lngPad * 2 >= 360 ? 180 : wrap(start + longitudeSpan + lngPad))
    }
}

struct MobileWidgetPlace: Codable, Hashable {
    let id: String
    let name: String
    let level: String
    let count: Int
    let bounds: MobileWidgetBounds
}

struct MobileWidgetAlbum: Codable, Hashable {
    let id: String
    let name: String
    let count: Int
    let years: [Int]
    var fileKey: String { SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined() }
}

/// Only approximate coordinates (.005 degrees), rounded hours and counts
/// leave the album process. Individual photo IDs and photo contents stay local.
struct MobileWidgetRow: Codable, Equatable {
    let hour: Int64
    let latCell: Int?
    let lngCell: Int?
    var weight: Int
    var date: Date { Date(timeIntervalSince1970: Double(hour) * 3600) }
    var coordinate: (Double, Double)? {
        guard let latCell, let lngCell else { return nil }
        return (Double(latCell) / 200, Double(lngCell) / 200)
    }

    init(date: Date, latitude: Double?, longitude: Double?) {
        hour = Int64(floor(date.timeIntervalSince1970 / 3600))
        if let latitude, let longitude, latitude.isFinite, longitude.isFinite,
           abs(latitude) <= 90, abs(longitude) <= 180 {
            latCell = Int((latitude * 200).rounded())
            lngCell = Int((longitude * 200).rounded())
        } else { latCell = nil; lngCell = nil }
        weight = 1
    }

    init(from decoder: Decoder) throws {
        var values = try decoder.unkeyedContainer()
        hour = try values.decode(Int64.self)
        latCell = try values.decodeIfPresent(Int.self)
        lngCell = try values.decodeIfPresent(Int.self)
        weight = try values.decode(Int.self)
        guard weight > 0, weight <= 10_000_000,
              latCell.map({ (-18_000...18_000).contains($0) }) ?? true, lngCell.map({ (-36_000...36_000).contains($0) }) ?? true,
              (latCell == nil) == (lngCell == nil) else { throw MobileWidgetError.invalid }
    }

    func encode(to encoder: Encoder) throws {
        var values = encoder.unkeyedContainer()
        try values.encode(hour)
        try values.encode(latCell)
        try values.encode(lngCell)
        try values.encode(weight)
    }
}

struct MobileWidgetCatalog: Codable {
    let generation: String
    let created: Date
    let partial: Bool
    let albums: [MobileWidgetAlbum]
    var places: [MobileWidgetPlace]
}

enum MobileWidgetError: Error { case denied, invalid, unavailable }

enum MobileWidgetStore {
    static let group = "group.cn.shiguang.album"
    static let kind = "ShiguangPhotoMapWidget"
    static var root: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent("PhotoWidget", isDirectory: true)
    }

    static func catalog() -> MobileWidgetCatalog? {
        guard let root, let data = try? Data(contentsOf: root.appendingPathComponent("catalog.json")),
              let catalog = try? JSONDecoder().decode(MobileWidgetCatalog.self, from: data),
              UUID(uuidString: catalog.generation) != nil else { return nil }
        return catalog
    }

    static func rows(_ album: MobileWidgetAlbum, year: Int, generation: String) -> [MobileWidgetRow]? {
        guard let root, UUID(uuidString: generation) != nil,
              let data = try? Data(contentsOf: file(root.appendingPathComponent(generation), album: album, year: year)) else { return nil }
        return try? JSONDecoder().decode([MobileWidgetRow].self, from: data)
    }

    static func file(_ folder: URL, album: MobileWidgetAlbum, year: Int) -> URL {
        folder.appendingPathComponent("\(album.fileKey)-\(year).json")
    }

    static func write<T: Encodable>(_ value: T, to url: URL) throws {
        try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static func year(_ date: Date) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return calendar.component(.year, from: date)
    }

    static func append(_ row: MobileWidgetRow, to rows: inout [MobileWidgetRow]) {
        if let last = rows.last, last.hour == row.hour, last.latCell == row.latCell, last.lngCell == row.lngCell {
            rows[rows.count - 1].weight += row.weight
        } else { rows.append(row) }
    }
}

enum MobileWidgetPeriod {
    static func valid(_ value: String) -> Bool {
        ["all", "recent30", "year", "month"].contains(value) ||
        value.range(of: "^year:(19|20)[0-9]{2}$", options: .regularExpression) != nil
    }

    static func range(_ value: String, now: Date) -> DateInterval? {
        if value == "all" { return nil }
        if value == "recent30" { return DateInterval(start: now.addingTimeInterval(-30 * 86_400), end: now) }
        let calendar = Calendar.current
        if value.hasPrefix("year:"), let year = Int(value.dropFirst(5)),
           let start = calendar.date(from: DateComponents(year: year, month: 1, day: 1)),
           let end = calendar.date(byAdding: .year, value: 1, to: start) { return DateInterval(start: start, end: end) }
        return calendar.dateInterval(of: value == "year" ? .year : .month, for: now)
    }

    static func name(_ value: String) -> String {
        switch value {
        case "all": return "全部时间"
        case "recent30": return "最近30天"
        case "year": return "本年"
        case "month": return "本月"
        default: return value.hasPrefix("year:") ? String(value.dropFirst(5)) + "年" : "本月"
        }
    }
}

struct MobileWidgetOpen: Codable {
    let period: String
    let mode: String
    let albumId: String?
    let placeId: String?
    let placeName: String?
    let bounds: MobileWidgetBounds?
    let viewBounds: MobileWidgetBounds?
    let autoplay: Bool
    let invalidPlace: Bool?

    var valid: Bool {
        MobileWidgetPeriod.valid(period) && ["heat", "route", "both"].contains(mode) &&
        ((albumId?.count ?? 0) <= 256) && ((placeId?.count ?? 0) <= 256) && ((placeName?.count ?? 0) <= 160) &&
        (bounds?.valid ?? true) && (viewBounds?.valid ?? true)
    }

    var url: URL {
        guard let data = try? JSONEncoder().encode(self) else { return URL(string: "shiguang-widget://open")! }
        let encoded = data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        return URL(string: "shiguang-widget://open?data=" + encoded)!
    }

    static func read(_ url: URL) -> Self? {
        guard url.scheme == "shiguang-widget", url.host == "open",
              let data = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "data" })?.value,
              data.count <= 4096 else { return nil }
        var base = data.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base.count % 4 != 0 { base += "=" }
        guard let bytes = Data(base64Encoded: base), let result = try? JSONDecoder().decode(Self.self, from: bytes),
              result.valid else { return nil }
        return result
    }

    var object: [String: Any]? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}

#if !SHIGUANG_WIDGET
@MainActor
final class MobileWidgetSupport {
    private let catalog: MobilePhotoCatalog
    private var refreshTask: Task<Void, Never>?
    private var refreshVersion = 0
    private var lastRefresh = Date.distantPast
    private var places: [MobileWidgetPlace] = []
    private var pendingOpen: MobileWidgetOpen?

    init(catalog: MobilePhotoCatalog) {
        self.catalog = catalog
        places = MobileWidgetStore.catalog()?.places ?? []
    }

    var available: Bool {
        if #available(iOS 17.0, *) {
            guard let url = Bundle.main.builtInPlugInsURL?.appendingPathComponent("ShiguangWidget.appex") else { return false }
            return FileManager.default.fileExists(atPath: url.path)
        }
        return false
    }
    var groupAvailable: Bool { MobileWidgetStore.root != nil }

    func receive(url: URL) -> Bool {
        guard url.scheme == "shiguang-widget", url.host == "open" else { return false }
        pendingOpen = MobileWidgetOpen.read(url) ?? MobileWidgetOpen(period: "all", mode: "heat", albumId: "all",
            placeId: nil, placeName: nil, bounds: nil, viewBounds: nil, autoplay: false, invalidPlace: nil)
        return true
    }

    func consumeOpenRequest() -> [String: Any]? {
        defer { pendingOpen = nil }
        return pendingOpen?.object
    }

    func updatePlaces(_ data: Data) async throws {
        struct PlaceInput: Decodable {
            let id: String; let name: String; let level: String; let count: Int
            let south: Double; let west: Double; let north: Double; let east: Double
        }
        let access = await catalog.access()
        guard access.allowed, !access.partial else { throw MobileWidgetError.denied }
        guard data.count <= 32_000 else { throw MobileWidgetError.invalid }
        let inputs = try JSONDecoder().decode([PlaceInput].self, from: data)
        guard inputs.count <= 100 else { throw MobileWidgetError.invalid }
        var seen = Set<String>()
        let updated: [MobileWidgetPlace] = inputs.compactMap { value in
            let bounds = MobileWidgetBounds(south: value.south, west: value.west, north: value.north, east: value.east)
            guard bounds.valid, !value.id.isEmpty, value.id.count <= 256, value.name.count <= 160,
                  ["city", "region"].contains(value.level), value.count > 0, seen.insert(value.id).inserted else { return nil }
            return MobileWidgetPlace(id: value.id, name: value.name, level: value.level, count: value.count, bounds: bounds)
        }
        guard updated != places else { return }
        places = updated
        if var snapshot = MobileWidgetStore.catalog(), !snapshot.partial, let root = MobileWidgetStore.root {
            snapshot.places = updated
            try MobileWidgetStore.write(snapshot, to: root.appendingPathComponent("catalog.json"))
            WidgetCenter.shared.reloadTimelines(ofKind: MobileWidgetStore.kind)
        }
    }

    func refresh(force: Bool = false) {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        guard status == .authorized || status == .limited else {
            refreshVersion += 1
            refreshTask?.cancel(); refreshTask = nil
            places.removeAll()
            if let root = MobileWidgetStore.root { try? FileManager.default.removeItem(at: root) }
            WidgetCenter.shared.reloadTimelines(ofKind: MobileWidgetStore.kind)
            return
        }
        if status == .limited {
            places.removeAll()
            if force || MobileWidgetStore.catalog()?.partial == false, let root = MobileWidgetStore.root {
                try? FileManager.default.removeItem(at: root)
            }
        }
        guard force || Date().timeIntervalSince(lastRefresh) >= 30 else { return }
        lastRefresh = Date()
        guard let root = MobileWidgetStore.root else {
            WidgetCenter.shared.reloadTimelines(ofKind: MobileWidgetStore.kind)
            return
        }
        if refreshTask != nil && !force { return }
        refreshTask?.cancel()
        refreshVersion += 1
        let version = refreshVersion
        refreshTask = Task { [weak self] in
            guard let self else { return }
            defer { if self.refreshVersion == version { self.refreshTask = nil } }
            let generation = UUID().uuidString
            let folder = root.appendingPathComponent(generation, isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let list = try await self.catalog.albumList().albums
                var albums: [MobileWidgetAlbum] = []
                for album in list {
                    try Task.checkCancellation()
                    let entries = try await self.catalog.index(for: album.id).items
                    var byYear: [Int: [MobileWidgetRow]] = [:]
                    for entry in entries.reversed() {
                        let date = Date(timeIntervalSince1970: entry.takenAt / 1000)
                        let row = MobileWidgetRow(date: date, latitude: entry.lat, longitude: entry.lng)
                        MobileWidgetStore.append(row, to: &byYear[MobileWidgetStore.year(date), default: []])
                    }
                    let item = MobileWidgetAlbum(id: album.id, name: album.name, count: entries.count, years: byYear.keys.sorted())
                    for (year, rows) in byYear { try MobileWidgetStore.write(rows, to: MobileWidgetStore.file(folder, album: item, year: year)) }
                    albums.append(item)
                }
                try Task.checkCancellation()
                guard PHPhotoLibrary.authorizationStatus(for: .readWrite) == status, self.refreshVersion == version else {
                    throw MobileWidgetError.denied
                }
                let snapshot = MobileWidgetCatalog(generation: generation, created: Date(), partial: status == .limited,
                    albums: albums, places: status == .authorized ? self.places : [])
                let oldGeneration = MobileWidgetStore.catalog()?.generation
                try MobileWidgetStore.write(snapshot, to: root.appendingPathComponent("catalog.json"))
                let files = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
                for file in files where UUID(uuidString: file.lastPathComponent) != nil &&
                    file.lastPathComponent != generation && file.lastPathComponent != oldGeneration {
                    try? FileManager.default.removeItem(at: file)
                }
                WidgetCenter.shared.reloadTimelines(ofKind: MobileWidgetStore.kind)
            } catch {
                try? FileManager.default.removeItem(at: folder)
                if !Task.isCancelled, self.refreshVersion == version {
                    self.lastRefresh = .distantPast
                    WidgetCenter.shared.reloadTimelines(ofKind: MobileWidgetStore.kind)
                }
            }
        }
    }
}
#endif
