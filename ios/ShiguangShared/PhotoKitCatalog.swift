import CoreLocation
import Foundation
@preconcurrency import Photos
import UIKit

struct MobilePhotoAccess: Encodable {
    let allowed: Bool
    let partial: Bool
    let location: Bool
    var mapConfigured = false
    var mapEnabled = false
    var mapProvider = "offline"
    var mapProviders: [String] = []
    var amapConfigured = false
    var googleConfigured = false
    var addressConsent = false
    var weatherEnabled = false
    var birthdayEnabled = false
}

struct MobileAlbum: Encodable {
    let id: String
    let name: String
    let count: Int
    let coverId: String?
}

struct MobileAlbumCatalog: Encodable {
    let albums: [MobileAlbum]
}

struct MobilePhotoEntry: Encodable {
    let id: String
    let takenAt: Double
    let captured: Bool
    let assetKey: String
    let captureGroup: String?
    let status: String?
    let lat: Double?
    let lng: Double?
}

struct MobilePhotoIndex: Encodable {
    let items: [MobilePhotoEntry]
    var total: Int { items.count }

    private enum CodingKeys: String, CodingKey { case items, total }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(items, forKey: .items)
        try container.encode(total, forKey: .total)
    }
}

struct MobilePhotoReference: Encodable {
    let time: Double
    let lat: Double
    let lng: Double
    let sameAlbum: Bool
}

enum MobileCatalogError: Error {
    case denied
    case missing
    case invalid
}

/// The IDs sent into the web view are stable URL-safe encodings. Only assets
/// found in the currently authorized PhotoKit catalog can be fetched by ID.
actor MobilePhotoCatalog {
    private struct LocationRecord: Codable {
        let modified: Date?
        let captured: Date?
        let lat: Double?
        let lng: Double?
    }

    private var collections: [String: PHAssetCollection] = [:]
    private var assets: [String: PHAsset] = [:]
    private var indexes: [String: [MobilePhotoEntry]] = [:]
    private var lastAuthorization: PHAuthorizationStatus?
    private var authorizedIDs: Set<String>?
    private let locationFile = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("shiguang-photo-locations.json")
    private var locations: [String: LocationRecord] = [:]
    private var saveTask: Task<Void, Never>?
    private var automaticScan = !UserDefaults.standard.bool(forKey: "shiguang-location-scan-paused")

    init() {
        if let data = try? Data(contentsOf: locationFile),
           let saved = try? JSONDecoder().decode([String: LocationRecord].self, from: data) {
            locations = saved
        }
    }

    func access() -> MobilePhotoAccess {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if lastAuthorization != status {
            invalidate()
            lastAuthorization = status
        }
        let allowed = status == .authorized || status == .limited
        return MobilePhotoAccess(allowed: allowed, partial: status == .limited, location: allowed)
    }

    func invalidate() {
        collections.removeAll()
        assets.removeAll()
        indexes.removeAll()
        authorizedIDs = nil
    }

    private func requireAccess() throws {
        guard access().allowed else { throw MobileCatalogError.denied }
    }

    private func identifier(_ localIdentifier: String, prefix: String) -> String {
        let encoded = Data(localIdentifier.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return prefix + encoded
    }

    private func fetchOptions() -> PHFetchOptions {
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        return options
    }

    private func register(_ asset: PHAsset) -> String {
        let id = identifier(asset.localIdentifier, prefix: "p-")
        assets[id] = asset
        return id
    }

    func automaticScanEnabled() -> Bool { automaticScan }

    func setAutomaticScan(_ enabled: Bool) {
        automaticScan = enabled
        UserDefaults.standard.set(!enabled, forKey: "shiguang-location-scan-paused")
        indexes.removeAll()
    }

    func resetLocationCache(rebuild: Bool) throws {
        saveTask?.cancel(); saveTask = nil
        if FileManager.default.fileExists(atPath: locationFile.path) {
            try FileManager.default.removeItem(at: locationFile)
        }
        locations.removeAll()
        setAutomaticScan(rebuild)
        invalidate()
    }

    private func scheduleLocationSave() {
        guard saveTask == nil else { return }
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            await self?.persistLocations()
        }
    }

    func persistLocations() {
        saveTask?.cancel(); saveTask = nil
        guard let data = try? JSONEncoder().encode(locations) else { return }
        try? FileManager.default.createDirectory(at: locationFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: locationFile, options: .atomic)
    }

    private func location(for asset: PHAsset, id: String, resolve: Bool) -> LocationRecord? {
        if let stored = locations[id], stored.modified == asset.modificationDate, stored.captured == asset.creationDate {
            return stored
        }
        if locations.removeValue(forKey: id) != nil { scheduleLocationSave() }
        guard resolve else { return nil }
        let coordinate = asset.location?.coordinate
        let valid = coordinate.map { CLLocationCoordinate2DIsValid($0) && $0.latitude.isFinite && $0.longitude.isFinite } ?? false
        let record = LocationRecord(modified: asset.modificationDate, captured: asset.creationDate,
                                    lat: valid ? coordinate?.latitude : nil, lng: valid ? coordinate?.longitude : nil)
        locations[id] = record
        scheduleLocationSave()
        return record
    }

    private func entry(for asset: PHAsset, album: String, resolveLocation: Bool) -> MobilePhotoEntry {
        let id = register(asset)
        let date = asset.creationDate ?? asset.modificationDate ?? Date(timeIntervalSince1970: 0)
        let position = location(for: asset, id: id, resolve: resolveLocation)
        let status = position.map { $0.lat != nil && $0.lng != nil ? "gps" : "no-gps" }
        return MobilePhotoEntry(id: id, takenAt: date.timeIntervalSince1970 * 1000,
                                captured: asset.creationDate != nil, assetKey: id,
                                captureGroup: album == "all" ? nil : album,
                                status: status, lat: position?.lat, lng: position?.lng)
    }

    func albumList() throws -> MobileAlbumCatalog {
        try requireAccess()
        let options = fetchOptions()
        let all = PHAsset.fetchAssets(with: options)
        var result = [MobileAlbum(id: "all", name: "所有照片", count: all.count,
                                  coverId: all.firstObject.map(register))]

        for type in [PHAssetCollectionType.album, .smartAlbum] {
            let fetched = PHAssetCollection.fetchAssetCollections(with: type, subtype: .any, options: nil)
            fetched.enumerateObjects { collection, _, _ in
                if collection.assetCollectionSubtype == .smartAlbumUserLibrary ||
                    collection.assetCollectionSubtype == .smartAlbumAllHidden { return }
                let photos = PHAsset.fetchAssets(in: collection, options: options)
                guard photos.count > 0 else { return }
                let id = self.identifier(collection.localIdentifier, prefix: "a-")
                self.collections[id] = collection
                result.append(MobileAlbum(id: id, name: collection.localizedTitle ?? "相册", count: photos.count,
                                          coverId: photos.firstObject.map(self.register)))
            }
        }
        return MobileAlbumCatalog(albums: result)
    }

    func index(for album: String) throws -> MobilePhotoIndex {
        try buildIndex(for: album, forceLocation: false)
    }

    /// A native backfill may read every authorized photo without opening an album in the UI.
    func backfillLocations() throws -> [MobilePhotoEntry] {
        try buildIndex(for: "all", forceLocation: true).items
    }

    private func buildIndex(for album: String, forceLocation: Bool) throws -> MobilePhotoIndex {
        try requireAccess()
        if let cached = indexes[album], !forceLocation || cached.allSatisfy({ $0.status != nil }) {
            return MobilePhotoIndex(items: cached)
        }

        let options = fetchOptions()
        let fetched: PHFetchResult<PHAsset>
        if album == "all" {
            fetched = PHAsset.fetchAssets(with: options)
        } else {
            if collections[album] == nil { _ = try albumList() }
            guard let collection = collections[album] else { throw MobileCatalogError.missing }
            fetched = PHAsset.fetchAssets(in: collection, options: options)
        }

        var entries: [MobilePhotoEntry] = []
        entries.reserveCapacity(fetched.count)
        fetched.enumerateObjects { asset, _, _ in
            entries.append(self.entry(for: asset, album: album, resolveLocation: forceLocation || self.automaticScan))
        }
        if album == "all" {
            let allowed = Set(entries.map(\.id))
            authorizedIDs = allowed
            let count = locations.count
            locations = locations.filter { allowed.contains($0.key) }
            if count != locations.count { scheduleLocationSave() }
        }
        indexes[album] = entries
        return MobilePhotoIndex(items: entries)
    }

    func positions(album: String, offset: Int, count: Int) throws -> [MobilePhotoEntry] {
        guard offset >= 0, (1...8).contains(count) else { throw MobileCatalogError.invalid }
        var entries = try index(for: album).items
        guard offset <= entries.count, count <= entries.count - offset else { throw MobileCatalogError.invalid }
        for index in offset..<(offset + count) {
            if let asset = assets[entries[index].id] {
                entries[index] = entry(for: asset, album: album, resolveLocation: true)
            }
        }
        indexes[album] = entries
        return Array(entries[offset..<(offset + count)])
    }

    func references(for id: String) throws -> [MobilePhotoReference] {
        try requireAccess()
        guard let target = assets[id], let date = target.creationDate ?? target.modificationDate else {
            throw MobileCatalogError.missing
        }
        let center = date.timeIntervalSince1970 * 1000
        let entries = try index(for: "all").items
        let groups = indexes.filter { $0.key != "all" && $0.value.contains { $0.id == id } }
        let nearby = entries.filter { entry in
            entry.id != id && entry.captured && entry.status == "gps" && abs(entry.takenAt - center) <= 90 * 60 * 1000
        }.sorted { abs($0.takenAt - center) < abs($1.takenAt - center) }.prefix(24)
        return nearby.compactMap { entry in
            guard let lat = entry.lat, let lng = entry.lng else { return nil }
            return MobilePhotoReference(time: entry.takenAt, lat: lat, lng: lng,
                                        sameAlbum: groups.values.contains { $0.contains { $0.id == entry.id } })
        }
    }

    func photoLocation(id: String) throws -> (coordinate: CLLocationCoordinate2D, date: Date?) {
        try requireAccess()
        // Re-read the authorized asset, even when a worker resumes in a fresh
        // process or the user's limited-library selection has changed.
        guard id.hasPrefix("p-"), id.count <= 512 else { throw MobileCatalogError.missing }
        var encoded = String(id.dropFirst(2)).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while encoded.count % 4 != 0 { encoded += "=" }
        guard let data = Data(base64Encoded: encoded), let localID = String(data: data, encoding: .utf8),
              identifier(localID, prefix: "p-") == id,
              let asset = PHAsset.fetchAssets(withLocalIdentifiers: [localID], options: fetchOptions()).firstObject,
              let coordinate = asset.location?.coordinate, CLLocationCoordinate2DIsValid(coordinate),
              coordinate.latitude.isFinite, coordinate.longitude.isFinite else { throw MobileCatalogError.missing }
        return (coordinate, asset.creationDate)
    }

    func image(id: String, edge: Int, thumbnail: Bool) async throws -> Data {
        try requireAccess()
        guard let asset = assets[id] else { throw MobileCatalogError.missing }
        let size = max(64, min(2048, edge))
        let data = await Task.detached(priority: .userInitiated) { () -> Data? in
            let options = PHImageRequestOptions()
            options.isSynchronous = true
            options.isNetworkAccessAllowed = false
            options.deliveryMode = .highQualityFormat
            options.resizeMode = .fast
            var result: Data?
            PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: size, height: size),
                                                  contentMode: thumbnail ? .aspectFill : .aspectFit,
                                                  options: options) { image, _ in
                result = image?.jpegData(compressionQuality: thumbnail ? 0.78 : 0.88)
            }
            return result
        }.value
        try requireAccess()
        guard assets[id] != nil, let data else { throw MobileCatalogError.missing }
        return data
    }

    func delete(id: String) async throws {
        try requireAccess()
        guard let asset = assets[id] else { throw MobileCatalogError.missing }
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetChangeRequest.deleteAssets([asset] as NSArray)
        }
        invalidate()
    }

    func deleteBatch(ids: [String]) async throws -> (removed: [String], bytes: Int64) {
        try requireAccess()
        var targets: [(String, PHAsset)] = []
        var totalBytes: Int64 = 0
        for id in ids.prefix(50) {
            guard let asset = assets[id] else { continue }
            targets.append((id, asset))
            for resource in PHAssetResource.assetResources(for: asset) {
                if let size = resource.value(forKey: "fileSize") as? Int64, size > 0 {
                    totalBytes += size
                    break
                }
            }
        }
        guard !targets.isEmpty else { throw MobileCatalogError.missing }
        let phAssets = targets.map(\.1) as NSArray
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetChangeRequest.deleteAssets(phAssets)
        }
        invalidate()
        return (targets.map(\.0), totalBytes)
    }

    func cachedCounts() -> (total: Int, located: Int, bytes: Int) {
        guard access().allowed else { return (0, 0, 0) }
        if authorizedIDs == nil {
            var allowed = Set<String>()
            PHAsset.fetchAssets(with: fetchOptions()).enumerateObjects { asset, _, _ in
                allowed.insert(self.identifier(asset.localIdentifier, prefix: "p-"))
            }
            authorizedIDs = allowed
        }
        let current = locations.filter { authorizedIDs?.contains($0.key) == true }
        let bytes = (try? locationFile.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        return (current.count, current.values.filter { $0.lat != nil && $0.lng != nil }.count, bytes)
    }
}
