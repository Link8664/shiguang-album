import CoreLocation
import EventKit
import Foundation
import MapKit
import UIKit
#if SHIGUANG_AMAP
import AMapFoundationKit
import AMapSearchKit
#endif

@MainActor
final class MobilePhotoContext {
    struct Address: Codable {
        let label: String
        let area: String?
        let saved: Date
    }

    struct Birthday: Encodable {
        let date: String
        let labels: [String]
    }

    private let defaults = UserDefaults.standard
    private let addressFile = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("shiguang-addresses.json")
    private let eventStore = EKEventStore()
    private let geocoder = CLGeocoder()
    private let areaGeocoder = CLGeocoder()
    private var detailMapRequest: AnyObject?
    private var areaMapRequest: AnyObject?
    private var detailQueryGeneration = 0
    private var areaQueryGeneration = 0
    var amapKeyProvider: (() -> String?)?
    #if SHIGUANG_AMAP
    private let detailAMap = MobileAMapAddress()
    private let areaAMap = MobileAMapAddress()
    #endif
    private var addresses: [String: Address] = [:]
    private var addressGeneration = 0
    private var areaTask: Task<Void, Never>?
    private var areaGeneration = 0
    private var areaPaused = false
    private var areaTotal = 0
    private var areaDone = 0
    private var areaSkipped = 0
    private var areaState = "idle"
    private var areaRetryAt: Date?
    private var areaCatalog: MobilePhotoCatalog?
    private var backgroundTask = UIBackgroundTaskIdentifier.invalid
    private var observers: [NSObjectProtocol] = []

    init() {
        if let data = try? Data(contentsOf: addressFile),
           let value = try? JSONDecoder().decode([String: Address].self, from: data) {
            addresses = value.filter { Date().timeIntervalSince($0.value.saved) <= 7 * 86_400 }
        }
        areaPaused = defaults.bool(forKey: "shiguang-address-backfill-paused")
        if defaults.bool(forKey: "shiguang-address-backfill-pending") { areaState = areaPaused ? "paused" : "interrupted" }
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.endBackgroundTask()
                if let catalog = self.areaCatalog { self.activateAddressBackfill(catalog: catalog) }
            }
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.enterBackground() }
        })
    }

    deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }

    var addressConsent: Bool {
        get { defaults.bool(forKey: "shiguang-address-consent") }
        set {
            defaults.set(newValue, forKey: "shiguang-address-consent")
            if !newValue {
                amapAddressConsent = false
                addressGeneration += 1; cancelAddressQuery(area: false)
                pauseAddressBackfill()
            }
        }
    }

    var amapAddressConsent: Bool {
        get { addressConsent && defaults.bool(forKey: "shiguang-amap-address-consent") }
        set {
            defaults.set(newValue, forKey: "shiguang-amap-address-consent")
            if !newValue { cancelAMapQueries() }
        }
    }

    func cancelAMapQueries() {
        #if SHIGUANG_AMAP
        detailAMap.cancel()
        areaAMap.cancel()
        #endif
    }

    #if DEBUG && SHIGUANG_AMAP
    /// Explicit device-test probe using a fixed, public landmark. It does
    /// not inspect the photo library or modify the user's address cache.
    func debugPublicAMapAddress() async {
        guard ProcessInfo.processInfo.arguments.contains("-shiguang-test-amap-address"),
              let key = amapKeyProvider?(), !key.isEmpty else {
            NSLog("[ShiguangAddressProbe] 未获高德地图授权")
            return
        }
        let point = CLLocationCoordinate2D(latitude: 31.2397, longitude: 121.4998)
        let probe = MobileAMapAddress()
        do {
            let address = try await probe.query(point, key: key, area: false)
            NSLog("[ShiguangAddressProbe] 高德逆地理编码成功，取得地址标签（%ld 字）", address.label.count)
        } catch {
            let failure = error as NSError
            NSLog("[ShiguangAddressProbe] 高德逆地理编码失败（%@ %ld）", failure.domain, failure.code)
        }
    }
    #endif

    var calendarAllowed: Bool {
        let status = EKEventStore.authorizationStatus(for: .event)
        if #available(iOS 17.0, *) { return status == .fullAccess }
        return status == .authorized
    }

    var birthdayEnabled: Bool {
        get { calendarAllowed && defaults.bool(forKey: "shiguang-birthdays") }
        set { defaults.set(newValue, forKey: "shiguang-birthdays") }
    }

    func requestCalendar() async -> Bool {
        if calendarAllowed { return true }
        do {
            if #available(iOS 17.0, *) { return try await eventStore.requestFullAccessToEvents() }
            return try await eventStore.requestAccess(to: .event)
        } catch { return false }
    }

    func birthdays(year: Int) throws -> [Birthday] {
        guard birthdayEnabled, (1...9998).contains(year) else { throw MobileCatalogError.denied }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard let start = calendar.date(from: DateComponents(year: year, month: 1, day: 1)),
              let end = calendar.date(byAdding: .year, value: 1, to: start) else { return [] }
        let predicate = eventStore.predicateForEvents(withStart: start, end: end, calendars: nil)
        var dates: [String: Set<String>] = [:]
        let format = DateFormatter()
        format.calendar = calendar
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        for event in eventStore.events(matching: predicate) where event.status != .canceled {
            let title = event.title ?? ""
            guard event.calendar.type == .birthday || isBirthday(title) || isBirthday(event.calendar.title) else { continue }
            format.timeZone = event.isAllDay ? .current : event.timeZone ?? .current
            let date = format.string(from: event.startDate)
            guard date.hasPrefix(String(format: "%04d-", year)) else { continue }
            let label = title.isEmpty ? "生日" : String(title.prefix(80))
            if dates[date, default: []].count < 64 { dates[date, default: []].insert(label) }
        }
        return dates.keys.sorted().prefix(366).map { Birthday(date: $0, labels: dates[$0]!.sorted()) }
    }

    private func isBirthday(_ value: String) -> Bool {
        let text = value.lowercased()
        return text.contains("birthday") || text.contains("生日") || text.contains("诞辰") || text.contains("誕生日")
    }

    private func addressKey(_ point: CLLocationCoordinate2D) -> String {
        String(format: "%.4f:%.4f", point.latitude, point.longitude)
    }

    func cachedAddress(_ point: CLLocationCoordinate2D) -> Address? {
        let key = addressKey(point)
        guard let address = addresses[key], Date().timeIntervalSince(address.saved) <= 7 * 86_400 else { return nil }
        return address
    }

    private func areaKey(_ point: CLLocationCoordinate2D) -> String {
        "area:\(Int(floor(point.latitude * 1000 + 0.5))):\(Int(floor(point.longitude * 1000 + 0.5)))"
    }

    private func cachedAreaRecord(_ point: CLLocationCoordinate2D) -> Address? {
        guard let record = addresses[areaKey(point)], Date().timeIntervalSince(record.saved) <= 7 * 86_400 else { return nil }
        return record
    }

    func cachedArea(_ point: CLLocationCoordinate2D) -> String? {
        guard addressConsent else { return nil }
        return cachedAddress(point)?.area ?? cachedAreaRecord(point).flatMap { $0.label.isEmpty ? nil : $0.label }
    }

    private func areaLabel(_ place: CLPlacemark) -> String {
        var seen = Set<String>()
        return [place.administrativeArea, place.locality, place.subLocality].compactMap { $0 }
            .filter { !$0.isEmpty && seen.insert($0).inserted }.joined(separator: " · ")
    }

    private func cancelAddressQuery(area: Bool) {
        if area {
            areaQueryGeneration += 1
            areaGeocoder.cancelGeocode()
            #if SHIGUANG_AMAP
            areaAMap.cancel()
            #endif
        } else {
            detailQueryGeneration += 1
            geocoder.cancelGeocode()
            #if SHIGUANG_AMAP
            detailAMap.cancel()
            #endif
        }
        if #available(iOS 26.0, *) {
            let active = area ? areaMapRequest : detailMapRequest
            (active as? MKReverseGeocodingRequest)?.cancel()
            if area { areaMapRequest = nil } else { detailMapRequest = nil }
        }
    }

    private func queryAddress(_ point: CLLocationCoordinate2D, area: Bool,
                              canContinue: (() async -> Bool)? = nil) async throws -> Address {
        cancelAddressQuery(area: area)
        let generation = area ? areaQueryGeneration : detailQueryGeneration
        guard addressConsent, !Task.isCancelled, await canContinue?() ?? true,
              generation == (area ? areaQueryGeneration : detailQueryGeneration) else { throw MobileCatalogError.denied }
        do {
            return try await queryAppleAddress(point, area: area, generation: generation)
        } catch {
            #if SHIGUANG_AMAP
            guard addressConsent, amapAddressConsent, !Task.isCancelled,
                  generation == (area ? areaQueryGeneration : detailQueryGeneration),
                  let key = amapKeyProvider?(), !key.isEmpty,
                  await canContinue?() ?? true,
                  generation == (area ? areaQueryGeneration : detailQueryGeneration) else { throw error }
            let fallback = area ? areaAMap : detailAMap
            let address = try await fallback.query(point, key: key, area: area)
            guard addressConsent, amapAddressConsent, generation == (area ? areaQueryGeneration : detailQueryGeneration),
                  amapKeyProvider?() == key, await canContinue?() ?? true else { throw MobileCatalogError.denied }
            return address
            #else
            throw error
            #endif
        }
    }

    private func queryAppleAddress(_ point: CLLocationCoordinate2D, area: Bool, generation: Int) async throws -> Address {
        let location = CLLocation(latitude: point.latitude, longitude: point.longitude)
        let locale = Locale(identifier: "zh-Hans")
        if #available(iOS 26.0, *) {
            guard let request = MKReverseGeocodingRequest(location: location) else { throw MobileCatalogError.invalid }
            request.preferredLocale = locale
            if area { areaMapRequest = request } else { detailMapRequest = request }
            let timeout = Task {
                try? await Task.sleep(for: .seconds(12))
                if !Task.isCancelled { request.cancel() }
            }
            defer {
                timeout.cancel()
                if area && areaMapRequest === request { areaMapRequest = nil }
                if !area && detailMapRequest === request { detailMapRequest = nil }
            }
            guard let item = try await request.mapItems.first else { throw MobileCatalogError.missing }
            let representation = item.addressRepresentations
            let region = representation?.cityWithContext ?? representation?.cityName ?? representation?.regionName
            let label = representation?.fullAddress(includingRegion: true, singleLine: true) ?? item.address?.fullAddress ?? item.name ?? ""
            let text = area ? region ?? "" : label
            guard !text.isEmpty else { throw MobileCatalogError.missing }
            return Address(label: text, area: region, saved: Date())
        }
        let service = area ? areaGeocoder : geocoder
        let timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(12))
            guard let self, !Task.isCancelled,
                  generation == (area ? self.areaQueryGeneration : self.detailQueryGeneration) else { return }
            service.cancelGeocode()
        }
        defer { timeout.cancel() }
        guard let place = try await service.reverseGeocodeLocation(location, preferredLocale: locale).first else {
            throw MobileCatalogError.missing
        }
        let region = areaLabel(place)
        let fields = [place.country, place.administrativeArea, place.locality, place.subLocality, place.thoroughfare, place.subThoroughfare, place.name]
        var seen = Set<String>()
        let full = fields.compactMap { $0 }.filter { !$0.isEmpty && seen.insert($0).inserted }.joined(separator: " ")
        let label = area ? region : full
        guard !label.isEmpty else { throw MobileCatalogError.missing }
        return Address(label: label, area: region.isEmpty ? nil : region, saved: Date())
    }

    func resolveAddress(_ point: CLLocationCoordinate2D, canContinue: (() async -> Bool)? = nil) async throws -> Address {
        if let cached = cachedAddress(point) { return cached }
        guard addressConsent else { throw MobileCatalogError.denied }
        let generation = addressGeneration
        let value = try await queryAddress(point, area: false, canContinue: canContinue)
        guard addressConsent, generation == addressGeneration else { throw MobileCatalogError.denied }
        addresses[addressKey(point)] = value
        if let area = value.area, !area.isEmpty { addresses[areaKey(point)] = Address(label: area, area: area, saved: value.saved) }
        persist()
        return value
    }

    func startAddressBackfill(catalog: MobilePhotoCatalog) async -> Bool {
        guard addressConsent, await catalog.access().allowed else { return false }
        areaCatalog = catalog
        if areaTask != nil { return true }
        areaPaused = false; areaState = "preparing"; areaRetryAt = nil
        defaults.set(false, forKey: "shiguang-address-backfill-paused")
        defaults.set(true, forKey: "shiguang-address-backfill-pending")
        let generation = areaGeneration
        areaTask = Task { [weak self] in await self?.runAddressBackfill(catalog: catalog, generation: generation) }
        return true
    }

    func activateAddressBackfill(catalog: MobilePhotoCatalog) {
        areaCatalog = catalog
        if addressConsent && !areaPaused && defaults.bool(forKey: "shiguang-address-backfill-pending"), areaTask == nil {
            Task { [weak self] in _ = await self?.startAddressBackfill(catalog: catalog) }
        }
    }

    private func enterBackground() {
        guard areaTask != nil, backgroundTask == .invalid else { return }
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "拾光地址补全") { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.stopAddressBackfill()
                self.areaState = "interrupted"
            }
        }
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        let task = backgroundTask
        backgroundTask = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }

    private func stopAddressBackfill() {
        areaGeneration += 1
        areaTask?.cancel(); areaTask = nil
        cancelAddressQuery(area: true)
        areaRetryAt = nil
        endBackgroundTask()
    }

    func pauseAddressBackfill() {
        stopAddressBackfill()
        areaPaused = true; areaState = "paused"; areaRetryAt = nil
        defaults.set(true, forKey: "shiguang-address-backfill-paused")
    }

    func addressBackfillStatus() -> [String: Any] {
        let state = !addressConsent ? "disabled" : areaPaused ? "paused" : areaState
        var value: [String: Any] = ["state": state, "done": areaDone, "total": areaTotal,
                                    "remaining": max(0, areaTotal - areaDone - areaSkipped), "skipped": areaSkipped]
        if let areaRetryAt { value["retryAt"] = areaRetryAt.timeIntervalSince1970 * 1000 }
        return value
    }

    private struct AreaGroup {
        let coordinate: CLLocationCoordinate2D
        let photoID: String
        var count: Int
    }

    private func runAddressBackfill(catalog: MobilePhotoCatalog, generation: Int) async {
        defer {
            if generation == areaGeneration {
                areaTask = nil
                areaRetryAt = nil
                endBackgroundTask()
            }
        }
        guard let entries = try? await catalog.backfillLocations(), generation == areaGeneration, addressConsent else {
            if generation == areaGeneration { areaState = "error" }
            return
        }
        var groups: [String: AreaGroup] = [:]
        for (index, entry) in entries.enumerated() {
            guard generation == areaGeneration, !Task.isCancelled, addressConsent else { return }
            if let lat = entry.lat, let lng = entry.lng {
                let coordinate = CLLocationCoordinate2D(latitude: floor(lat * 1000 + 0.5) / 1000,
                                                         longitude: floor(lng * 1000 + 0.5) / 1000)
                let key = areaKey(coordinate)
                if groups[key] == nil { groups[key] = AreaGroup(coordinate: coordinate, photoID: entry.id, count: 1) }
                else { groups[key]?.count += 1 }
            }
            if index % 128 == 127 { await Task.yield() }
        }
        areaTotal = groups.values.reduce(0) { $0 + $1.count }
        areaDone = 0; areaSkipped = 0; areaState = "running"
        var lastRequest: Date?
        for group in groups.values {
            guard generation == areaGeneration, !Task.isCancelled, addressConsent, await catalog.access().allowed else { return }
            if let cached = cachedAreaRecord(group.coordinate) {
                if cached.label.isEmpty { areaSkipped += group.count } else { areaDone += group.count }
                continue
            }
            // System geocoding is rate limited. Group nearby photos and leave time
            // between automated queries; the direct photo action stays independent.
            if let lastRequest {
                let delay = 60 - Date().timeIntervalSince(lastRequest)
                if delay > 0 {
                    areaState = "retry"
                    areaRetryAt = Date().addingTimeInterval(delay)
                    try? await Task.sleep(for: .seconds(delay))
                    guard generation == areaGeneration, !Task.isCancelled, addressConsent else { return }
                    areaRetryAt = nil; areaState = "running"
                }
            }
            guard let current = try? await catalog.photoLocation(id: group.photoID),
                  areaKey(current.coordinate) == areaKey(group.coordinate), generation == areaGeneration else {
                if generation != areaGeneration { return }
                areaSkipped += group.count
                continue
            }
            lastRequest = Date()
            do {
                let address = try await queryAddress(group.coordinate, area: true) { [weak self] in
                    guard let self, generation == self.areaGeneration, self.addressConsent,
                          let photo = try? await catalog.photoLocation(id: group.photoID) else { return false }
                    return self.areaKey(photo.coordinate) == self.areaKey(group.coordinate)
                }
                guard generation == areaGeneration, addressConsent, !Task.isCancelled else { return }
                if let latest = try? await catalog.photoLocation(id: group.photoID), areaKey(latest.coordinate) == areaKey(group.coordinate) {
                    guard generation == areaGeneration, addressConsent, !Task.isCancelled else { return }
                    addresses[areaKey(group.coordinate)] = address
                    persist()
                    areaDone += group.count
                } else { areaSkipped += group.count }
            } catch {
                guard generation == areaGeneration, addressConsent, !Task.isCancelled else { return }
                let failure = error as NSError
                if (failure.domain == kCLErrorDomain && failure.code == CLError.geocodeFoundNoResult.rawValue)
                    || (failure.domain == MKErrorDomain && failure.code == MKError.placemarkNotFound.rawValue)
                    || error is MobileCatalogError {
                    addresses[areaKey(group.coordinate)] = Address(label: "", area: nil, saved: Date())
                    persist()
                    areaSkipped += group.count
                    continue
                }
                areaState = "error"
                return
            }
        }
        areaState = "done"
        defaults.set(false, forKey: "shiguang-address-backfill-pending")
    }

    var addressCount: Int { addresses.values.filter { Date().timeIntervalSince($0.saved) <= 7 * 86_400 }.count }
    var addressBytes: Int { (try? addressFile.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0 }

    func clearAddresses() {
        addressGeneration += 1
        cancelAddressQuery(area: false)
        pauseAddressBackfill()
        areaPaused = false; areaState = "idle"; areaDone = 0; areaTotal = 0; areaSkipped = 0
        defaults.set(false, forKey: "shiguang-address-backfill-paused")
        defaults.set(false, forKey: "shiguang-address-backfill-pending")
        addresses.removeAll()
        try? FileManager.default.removeItem(at: addressFile)
    }

    private func persist() {
        addresses = addresses.filter { Date().timeIntervalSince($0.value.saved) <= 7 * 86_400 }
        guard let data = try? JSONEncoder().encode(addresses) else { return }
        try? FileManager.default.createDirectory(at: addressFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: addressFile, options: .atomic)
    }
}

#if SHIGUANG_AMAP
/// Uses only the native iOS SDK key. A Web-service key is never substituted.
@MainActor
private final class MobileAMapAddress: NSObject, AMapSearchDelegate {
    private var search: AMapSearchAPI?
    private var request: AMapReGeocodeSearchRequest?
    private var continuation: CheckedContinuation<MobilePhotoContext.Address, Error>?
    private var token: UUID?
    private var timeout: Task<Void, Never>?
    private var area = false

    func query(_ point: CLLocationCoordinate2D, key: String, area: Bool) async throws -> MobilePhotoContext.Address {
        cancel()
        AMapSearchAPI.updatePrivacyShow(.didShow, privacyInfo: .didContain)
        AMapSearchAPI.updatePrivacyAgree(.didAgree)
        AMapServices.shared().enableHTTPS = true
        AMapServices.shared().apiKey = key
        let request = AMapReGeocodeSearchRequest()
        let converted = AMapCoordinateConvert(point, .GPS)
        guard CLLocationCoordinate2DIsValid(converted), converted.latitude.isFinite, converted.longitude.isFinite else {
            throw MobileCatalogError.invalid
        }
        request.location = AMapGeoPoint.location(withLatitude: CGFloat(converted.latitude), longitude: CGFloat(converted.longitude))
        request.requireExtension = false
        request.radius = area ? 300 : 100
        let api = AMapSearchAPI()
        api?.timeout = 10
        api?.delegate = self
        guard let api else { throw MobileCatalogError.missing }
        let id = UUID()
        self.token = id; self.search = api; self.request = request; self.area = area
        return try await withTaskCancellationHandler(operation: {
            try await withCheckedThrowingContinuation { continuation in
                self.continuation = continuation
                timeout = Task { [weak self] in
                    try? await Task.sleep(for: .seconds(12))
                    guard !Task.isCancelled else { return }
                    self?.complete(id: id, result: .failure(URLError(.timedOut)))
                }
                if Task.isCancelled { complete(id: id, result: .failure(CancellationError())) }
                else { api.aMapReGoecodeSearch(request) }
            }
        }, onCancel: {
            Task { @MainActor [weak self] in self?.complete(id: id, result: .failure(CancellationError())) }
        })
    }

    func cancel() {
        if let token { complete(id: token, result: .failure(CancellationError())) }
    }

    private func complete(id: UUID, result: Result<MobilePhotoContext.Address, Error>) {
        guard token == id else { return }
        token = nil
        timeout?.cancel(); timeout = nil
        let pending = continuation
        continuation = nil; request = nil
        search?.delegate = nil
        search?.cancelAllRequests(); search = nil
        pending?.resume(with: result)
    }

    nonisolated func onReGeocodeSearchDone(_ request: AMapReGeocodeSearchRequest!, response: AMapReGeocodeSearchResponse!) {
        Task { @MainActor [weak self] in
            guard let self, self.request === request, let token = self.token else { return }
            guard let value = response?.regeocode else {
                self.complete(id: token, result: .failure(MobileCatalogError.missing)); return
            }
            let components = value.addressComponent
            var seen = Set<String>()
            let region = [components?.province, components?.city, components?.district].compactMap { $0 }
                .filter { !$0.isEmpty && $0 != "[]" && seen.insert($0).inserted }.joined(separator: " · ")
            let label = self.area ? region : (value.formattedAddress ?? "")
            guard !label.isEmpty else { self.complete(id: token, result: .failure(MobileCatalogError.missing)); return }
            self.complete(id: token, result: .success(MobilePhotoContext.Address(label: label,
                                                                                 area: region.isEmpty ? nil : region,
                                                                                 saved: Date())))
        }
    }

    nonisolated func aMapSearchRequest(_ request: Any!, didFailWithError error: Error!) {
        Task { @MainActor [weak self] in
            guard let self, let pending = request as? AMapReGeocodeSearchRequest,
                  self.request === pending, let token = self.token else { return }
            self.complete(id: token, result: .failure(error ?? MobileCatalogError.missing))
        }
    }
}
#endif
