import CoreLocation
import CryptoKit
import Foundation
import Network
import UIKit

/// The same CC0 tz-lookup quadtree used by the shared web app and Android jobs.
private struct MobilePhotoTimeZones {
    private struct Table: Decodable { let tree: String; let zones: [String] }
    private let tree: [UInt8]
    private let zones: [String]

    init?() {
        guard let url = Bundle.main.url(forResource: "photo-timezones", withExtension: "json", subdirectory: "MobileWeb/assets"),
              let data = try? Data(contentsOf: url), let table = try? JSONDecoder().decode(Table.self, from: data) else { return nil }
        tree = Array(table.tree.utf8)
        zones = table.zones
    }

    func identifier(latitude: Double, longitude: Double) -> String? {
        guard latitude.isFinite, longitude.isFinite, abs(latitude) <= 90, abs(longitude) <= 180 else { return nil }
        if latitude == 90 { return "Etc/GMT" }
        var x = (180 + longitude) * 48 / 360.00000000000006
        var y = (90 - latitude) * 24 / 180.00000000000003
        var cellX = Int(x), cellY = Int(y), offset = -1
        var value = code(cellY * 96 + cellX * 2)
        for _ in 0..<35 {
            if value + zones.count >= 3136 { break }
            offset += value + 1
            x = ((x - Double(cellX)) * 2).truncatingRemainder(dividingBy: 2)
            y = ((y - Double(cellY)) * 2).truncatingRemainder(dividingBy: 2)
            cellX = Int(x); cellY = Int(y)
            value = code(offset * 8 + cellY * 4 + cellX * 2 + 2304)
        }
        let leaf = value + zones.count - 3136
        guard zones.indices.contains(leaf), TimeZone(identifier: zones[leaf]) != nil else { return nil }
        return zones[leaf]
    }

    private func code(_ index: Int) -> Int {
        guard tree.indices.contains(index), tree.indices.contains(index + 1) else { return 3136 }
        return Int(tree[index]) * 56 + Int(tree[index + 1]) - 1995
    }
}

@MainActor
final class MobileWeather {
    struct Hour: Codable {
        let time: Double
        let temp: Double?
        let code: Int?
    }

    struct Day: Codable {
        let code: Int?
        let min: Double?
        let max: Double?
        let hours: [Hour]
        let provisional: Bool
        let fetchedAt: Double
    }

    struct Row: Encodable {
        let key: String
        let status: String
        var weather: Day?
        var retryAt: Double?
        var stale: Bool?
    }

    private struct Job: Codable {
        let key: String
        let photoID: String
        let latitude: Int
        let longitude: Int
        let zone: String
        let start: Date
        let end: Date
        let provisional: Bool
    }

    private struct Retry: Codable { let date: Date; let attempts: Int }
    private struct Checkpoint: Codable {
        let jobs: [Job]
        let retries: [String: Retry]
        let unavailable: Set<String>
        let providerRetry: Date
        let counts: [String: Int]
        let ready: Set<String>
        let skipped: Set<String>
        let scanDone: Int
        let scanTotal: Int
    }
    private struct Hourly: Decodable {
        let time: [Double]
        let temperature_2m: [Double?]
        let weather_code: [Int?]
    }
    private struct Payload: Decodable { let hourly: Hourly }
    private enum FetchError: Error { case http(Int, Date?), data }

    private let defaults = UserDefaults.standard
    private let catalog: MobilePhotoCatalog
    private let zones = MobilePhotoTimeZones()
    private let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("ShiguangWeather", isDirectory: true)
    private var checkpointURL: URL { folder.appendingPathComponent("queue-v1.json") }
    private let session: URLSession
    private let network = NWPathMonitor()
    private var networkAvailable = true
    private var jobs: [String: Job] = [:]
    private var order: [String] = []
    private var retries: [String: Retry] = [:]
    private var unavailable: Set<String> = []
    private var worker: Task<Void, Never>?
    private var planner: Task<Void, Never>?
    private var planAgain = false
    private var forcePlanAgain = false
    private var planCompletedAt: Date?
    private var saveTask: Task<Void, Never>?
    private var generation = 0
    private var providerRetry = Date.distantPast
    private var requestStarted: Date?
    private var log: [[Any]] = []
    private var counts: [String: Int] = [:]
    private var filled: Set<String> = []
    private var skipped: Set<String> = []
    private var scanDone = 0
    private var scanTotal = 0
    private var cachedCount = 0
    private var cachedBytes = 0
    private var backgroundTask = UIBackgroundTaskIdentifier.invalid
    private var backgroundSuspended = false
    private var observers: [NSObjectProtocol] = []
    private(set) var paused = false

    init(catalog: MobilePhotoCatalog) {
        self.catalog = catalog
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 25
        config.waitsForConnectivity = true
        session = URLSession(configuration: config)
        paused = defaults.bool(forKey: "shiguang-history-weather-paused")
        if let data = try? Data(contentsOf: checkpointURL), let saved = try? JSONDecoder().decode(Checkpoint.self, from: data) {
            jobs = Dictionary(saved.jobs.map { ($0.key, $0) }, uniquingKeysWith: { _, new in new })
            order = saved.jobs.map(\.key)
            retries = saved.retries; unavailable = saved.unavailable; providerRetry = saved.providerRetry
            counts = saved.counts; filled = saved.ready; skipped = saved.skipped
            scanDone = saved.scanDone; scanTotal = saved.scanTotal
        }
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        for file in files where file.lastPathComponent.range(of: "^[0-9a-f]{64}\\.json$", options: .regularExpression) != nil {
            cachedCount += 1
            cachedBytes += (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        }
        network.pathUpdateHandler = { [weak self] path in
            Task { @MainActor in
                self?.networkAvailable = path.status == .satisfied
                if path.status == .satisfied { self?.startWorker() }
            }
        }
        network.start(queue: DispatchQueue(label: "cn.shiguang.weather-network"))
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.activate() }
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.enterBackground() }
        })
    }

    deinit {
        network.cancel()
        observers.forEach { NotificationCenter.default.removeObserver($0) }
    }

    var enabled: Bool { defaults.bool(forKey: "shiguang-history-weather") }

    func activate() {
        endBackgroundTask()
        backgroundSuspended = false
        guard enabled, !paused else { return }
        startWorker()
        if planCompletedAt.map({ Date().timeIntervalSince($0) > 6 * 3600 }) ?? true { prepareAll() }
    }

    func libraryChanged() {
        planCompletedAt = nil
        if planner != nil { planAgain = true }
        else { prepareAll() }
    }

    func setEnabled(_ value: Bool) {
        defaults.set(value, forKey: "shiguang-history-weather")
        if value { resume(); prepareAll() }
        else {
            stopWork()
            jobs.removeAll(); order.removeAll(); counts.removeAll(); filled.removeAll(); skipped.removeAll()
            scanDone = 0; scanTotal = 0
            persistCheckpoint()
        }
    }

    func pause() {
        paused = true
        defaults.set(true, forKey: "shiguang-history-weather-paused")
        stopWork()
        persistCheckpoint()
    }

    func resume() {
        paused = false
        defaults.set(false, forKey: "shiguang-history-weather-paused")
        startWorker()
    }

    /// Enqueue every eligible photo in the currently authorized PhotoKit library.
    func backfillAll() async -> Bool {
        guard enabled, await catalog.access().allowed else { return false }
        resume()
        prepareAll(force: true)
        return true
    }

    private func prepareAll(force: Bool = false) {
        guard enabled, !paused, !backgroundSuspended else { return }
        if planner != nil {
            if force { planAgain = true; forcePlanAgain = true }
            return
        }
        let token = generation
        planner = Task { [weak self] in await self?.planAll(token: token, force: force) }
    }

    private func planAll(token: Int, force: Bool) async {
        defer {
            if token == generation {
                planner = nil
                persistCheckpoint()
                if planAgain {
                    let force = forcePlanAgain
                    planAgain = false
                    forcePlanAgain = false
                    prepareAll(force: force)
                }
                if worker == nil && planner == nil { endBackgroundTask() }
            }
        }
        let autoScan = await catalog.automaticScanEnabled()
        guard force || autoScan else { return }
        guard let entries = try? await catalog.backfillLocations(), token == generation, enabled, !paused else { return }
        scanDone = 0; scanTotal = entries.count
        var nextCounts: [String: Int] = [:], nextReady: Set<String> = [], nextSkipped: Set<String> = []
        var representatives: [String: Job] = [:]
        var representativeOrder: [String] = []
        for (index, entry) in entries.enumerated() {
            if token != generation || Task.isCancelled || !enabled || paused { return }
            if entry.captured, let lat = entry.lat, let lng = entry.lng,
               let job = makeJob(photoID: entry.id, coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                                 date: Date(timeIntervalSince1970: entry.takenAt / 1000)) {
                nextCounts[job.key, default: 0] += 1
                if representatives[job.key] == nil {
                    representatives[job.key] = job
                    representativeOrder.append(job.key)
                    if let day = cached(job.key), !isStale(day) { nextReady.insert(job.key) }
                    else if unavailable.contains(job.key) { nextSkipped.insert(job.key) }
                }
            }
            scanDone = index + 1
            if index % 128 == 127 { await Task.yield() }
        }
        guard await catalog.access().allowed, token == generation, enabled, !paused, !Task.isCancelled else { return }
        counts = nextCounts; filled = nextReady; skipped = nextSkipped
        // Preserve urgent requests already enqueued while the scan was running. The newest
        // representative for each key comes from the currently authorized library.
        jobs = jobs.filter { representatives[$0.key] != nil && !nextReady.contains($0.key) && !nextSkipped.contains($0.key) }
        order = order.filter { jobs[$0] != nil }
        for key in representativeOrder where !nextReady.contains(key) && !nextSkipped.contains(key) {
            guard let job = representatives[key] else { continue }
            if jobs.updateValue(job, forKey: key) == nil { order.append(key) }
        }
        retries = retries.filter { jobs[$0.key] != nil }
        unavailable = unavailable.intersection(Set(representatives.keys))
        planCompletedAt = Date()
        startWorker()
    }

    private func stopWork() {
        generation += 1
        worker?.cancel(); worker = nil
        planner?.cancel(); planner = nil
        planAgain = false
        forcePlanAgain = false
        planCompletedAt = nil
        requestStarted = nil
        endBackgroundTask()
    }

    func clear() {
        setEnabled(false)
        retries.removeAll(); unavailable.removeAll(); providerRetry = .distantPast
        log.removeAll(); cachedCount = 0; cachedBytes = 0
        saveTask?.cancel(); saveTask = nil
        try? FileManager.default.removeItem(at: folder)
    }

    private func enterBackground() {
        persistCheckpoint()
        guard enabled, !paused, worker != nil || planner != nil, backgroundTask == .invalid else { return }
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "拾光天气补全") { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.backgroundSuspended = true
                self.stopWork()
                self.persistCheckpoint()
            }
        }
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        let task = backgroundTask
        backgroundTask = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }

    private func scheduleCheckpoint() {
        guard saveTask == nil else { return }
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            self?.persistCheckpoint()
        }
    }

    private func persistCheckpoint() {
        saveTask?.cancel(); saveTask = nil
        let value = Checkpoint(jobs: order.compactMap { jobs[$0] }, retries: retries, unavailable: unavailable,
                               providerRetry: providerRetry, counts: counts, ready: filled, skipped: skipped,
                               scanDone: scanDone, scanTotal: scanTotal)
        guard let data = try? JSONEncoder().encode(value) else { return }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: checkpointURL, options: .atomic)
        } catch { record("无法保存天气补全进度") }
    }

    func request(_ payload: [String: Any]) async throws -> [Row] {
        guard enabled, await catalog.access().allowed else { throw MobileCatalogError.denied }
        let token = generation
        guard let items = payload["items"] as? [[String: Any]], items.count <= 32 else { throw MobileCatalogError.invalid }
        let cacheOnly = payload["cacheOnly"] as? Bool == true
        let urgent = payload["urgent"] as? Bool == true
        var rows: [Row] = []
        var prioritized: [String] = []
        for item in items {
            guard let job = await validate(item) else { continue }
            guard enabled, token == generation else { throw MobileCatalogError.denied }
            let day = cached(job.key)
            let stale = day.map(isStale) ?? false
            let retryDate = max(retries[job.key]?.date ?? .distantPast, providerRetry)
            let retryAt = retryDate > Date() ? retryDate.timeIntervalSince1970 * 1000 : nil
            if let day {
                let permanent = unavailable.contains(job.key)
                rows.append(Row(key: job.key, status: "ready", weather: day,
                                retryAt: permanent ? 9_007_199_254_740_992 : retryAt, stale: stale && !permanent))
            }
            else if unavailable.contains(job.key) { rows.append(Row(key: job.key, status: "unavailable")) }
            else { rows.append(Row(key: job.key, status: retryAt != nil ? "error" : "pending", retryAt: retryAt)) }
            if !cacheOnly, (day == nil || stale), !unavailable.contains(job.key) {
                let existed = jobs.updateValue(job, forKey: job.key) != nil
                if urgent, !prioritized.contains(job.key) { prioritized.append(job.key) }
                if !existed { order.append(job.key) }
            }
        }
        guard enabled, token == generation else { throw MobileCatalogError.denied }
        if !prioritized.isEmpty {
            let keys = Set(prioritized)
            order = prioritized.filter { jobs[$0] != nil } + order.filter { !keys.contains($0) }
        }
        if !cacheOnly { scheduleCheckpoint(); startWorker() }
        return rows
    }

    private func validate(_ item: [String: Any]) async -> Job? {
        guard let key = item["key"] as? String, key.count <= 160,
              let photoID = item["photoId"] as? String, let zone = item["zone"] as? String,
              let context = try? await catalog.photoLocation(id: photoID), let date = context.date,
              let job = makeJob(photoID: photoID, coordinate: context.coordinate, date: date),
              job.key == key, job.zone == zone else { return nil }
        return job
    }

    private func makeJob(photoID: String, coordinate: CLLocationCoordinate2D, date: Date) -> Job? {
        guard let zoneID = zones?.identifier(latitude: coordinate.latitude, longitude: coordinate.longitude),
              let zone = TimeZone(identifier: zoneID) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let day = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: Date())
        guard calendar.component(.year, from: day) >= 1940, day <= today,
              let end = calendar.date(byAdding: .day, value: 1, to: day),
              let recent = calendar.date(byAdding: .day, value: -7, to: today) else { return nil }
        let components = calendar.dateComponents([.year, .month, .day], from: day)
        guard let year = components.year, let month = components.month, let date = components.day else { return nil }
        let dateString = String(format: "%04d-%02d-%02d", year, month, date)
        let latitude = Int(floor(coordinate.latitude * 10 + 0.5))
        let longitude = Int(floor(coordinate.longitude * 10 + 0.5))
        return Job(key: "\(latitude):\(longitude):\(zoneID):\(dateString)", photoID: photoID, latitude: latitude,
                   longitude: longitude, zone: zoneID, start: day, end: end, provisional: day >= recent)
    }

    private func isStale(_ day: Day) -> Bool {
        day.provisional && Date().timeIntervalSince1970 * 1000 - day.fetchedAt > 6 * 3_600_000
    }

    private func cacheURL(_ key: String) -> URL {
        let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appendingPathComponent(name + ".json")
    }

    private func cached(_ key: String) -> Day? {
        guard let data = try? Data(contentsOf: cacheURL(key)) else { return nil }
        return try? JSONDecoder().decode(Day.self, from: data)
    }

    private func store(_ day: Day, key: String) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = cacheURL(key), data = try JSONEncoder().encode(day)
        let existing = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize
        try data.write(to: url, options: .atomic)
        if existing == nil { cachedCount += 1 }
        cachedBytes += data.count - (existing ?? 0)
    }

    private func removeJob(_ key: String) {
        retries.removeValue(forKey: key)
        jobs.removeValue(forKey: key)
        order.removeAll { $0 == key }
        scheduleCheckpoint()
    }

    private func startWorker() {
        guard enabled, !paused, !backgroundSuspended, worker == nil, !order.isEmpty else { return }
        let token = generation
        worker = Task { [weak self] in await self?.run(token: token) }
    }

    private func run(token: Int) async {
        defer {
            if token == generation {
                worker = nil; requestStarted = nil
                persistCheckpoint()
                if planner == nil { endBackgroundTask() }
            }
        }
        while token == generation && enabled && !paused && !Task.isCancelled && !order.isEmpty {
            guard await catalog.access().allowed, token == generation, enabled, !paused, !Task.isCancelled else { return }
            let now = Date()
            if !networkAvailable || providerRetry > now {
                try? await Task.sleep(for: .seconds(3))
                continue
            }
            guard let offset = order.firstIndex(where: { (retries[$0]?.date ?? .distantPast) <= now }) else {
                try? await Task.sleep(for: .seconds(10))
                continue
            }
            let key = order[offset]
            guard let old = jobs[key] else { order.remove(at: offset); continue }
            if let day = cached(key), !isStale(day) { filled.insert(key); removeJob(key); continue }
            guard let context = try? await catalog.photoLocation(id: old.photoID), let date = context.date,
                  let job = makeJob(photoID: old.photoID, coordinate: context.coordinate, date: date), job.key == key else {
                if token != generation { return }
                // The photo may have changed or been withdrawn from limited access.
                if old.photoID == jobs[key]?.photoID { skipped.insert(key); removeJob(key) }
                continue
            }
            guard token == generation, enabled, !paused, !Task.isCancelled else { return }
            requestStarted = Date()
            do {
                let day = try await fetch(job)
                guard token == generation, enabled, !paused, !Task.isCancelled else { return }
                guard let latest = try? await catalog.photoLocation(id: job.photoID), let capture = latest.date,
                      makeJob(photoID: job.photoID, coordinate: latest.coordinate, date: capture)?.key == key else {
                    if job.photoID == jobs[key]?.photoID { skipped.insert(key); removeJob(key) }
                    requestStarted = nil
                    continue
                }
                guard token == generation, enabled, !paused, !Task.isCancelled else { return }
                try store(day, key: key)
                filled.insert(key); skipped.remove(key); removeJob(key)
                record("历史天气查询成功 · HTTP 200")
            } catch {
                guard token == generation, enabled, !paused, !Task.isCancelled else { return }
                let attempts = min(12, (retries[key]?.attempts ?? 0) + 1)
                var retry = Date().addingTimeInterval(min(3600, 30 * pow(2, Double(attempts))))
                switch error {
                case FetchError.http(429, let date):
                    providerRetry = max(Date().addingTimeInterval(60), date ?? Date().addingTimeInterval(900))
                    retry = providerRetry
                    record("天气服务限流，等待服务恢复")
                case FetchError.http(400, _), FetchError.http(404, _):
                    unavailable.insert(key); skipped.insert(key); removeJob(key)
                    record("天气服务无可用历史记录")
                    requestStarted = nil
                    continue
                case FetchError.http(let code, _): record("天气服务 HTTP \(code)，稍后重试")
                default:
                    let failure = error as NSError
                    record("天气查询失败（\(failure.domain) \(failure.code)），稍后重试")
                }
                retries[key] = Retry(date: retry, attempts: attempts)
                scheduleCheckpoint()
            }
            requestStarted = nil
            try? await Task.sleep(for: .milliseconds(800))
        }
    }

    private func fetch(_ job: Job) async throws -> Day {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(secondsFromGMT: 0)
        format.dateFormat = "yyyy-MM-dd"
        let host = job.provisional ? "api.open-meteo.com" : "archive-api.open-meteo.com"
        var url = URLComponents()
        url.scheme = "https"
        url.host = host
        url.path = job.provisional ? "/v1/forecast" : "/v1/archive"
        url.queryItems = [
            .init(name: "latitude", value: String(Double(job.latitude) / 10)),
            .init(name: "longitude", value: String(Double(job.longitude) / 10)),
            .init(name: "start_date", value: format.string(from: job.start)),
            .init(name: "end_date", value: format.string(from: job.end.addingTimeInterval(-1))),
            .init(name: "hourly", value: "weather_code,temperature_2m"),
            .init(name: "timezone", value: "GMT"),
            .init(name: "timeformat", value: "unixtime"),
        ]
        guard let endpoint = url.url else { throw FetchError.data }
        var request = URLRequest(url: endpoint)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("Shiguang-PhotoWeather/1", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw FetchError.data }
        guard response.statusCode == 200 else { throw FetchError.http(response.statusCode, retryDate(response.value(forHTTPHeaderField: "Retry-After"))) }
        guard data.count <= 256 * 1024 else { throw FetchError.data }
        return try decodeDay(data, start: job.start, end: job.end, provisional: job.provisional)
    }

    private func retryDate(_ header: String?) -> Date? {
        guard let header else { return nil }
        if let seconds = Double(header), seconds.isFinite { return Date().addingTimeInterval(max(0, min(86_400, seconds))) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return formatter.date(from: header).map { min($0, Date().addingTimeInterval(86_400)) }
    }

    private func decodeDay(_ data: Data, start: Date, end: Date, provisional: Bool) throws -> Day {
        let hourly = try JSONDecoder().decode(Payload.self, from: data).hourly
        guard hourly.time.count == hourly.temperature_2m.count, hourly.time.count == hourly.weather_code.count else { throw FetchError.data }
        let lower = start.timeIntervalSince1970, upper = end.timeIntervalSince1970
        let hours = hourly.time.indices.filter { lower <= hourly.time[$0] && hourly.time[$0] < upper }.map {
            Hour(time: hourly.time[$0] * 1000, temp: hourly.temperature_2m[$0], code: hourly.weather_code[$0])
        }
        let first = ceil(lower / 3600) * 3_600_000
        let expected = Int(ceil(upper / 3600) - ceil(lower / 3600))
        guard hours.count == expected, hours.first?.time == first,
              zip(hours, hours.dropFirst()).allSatisfy({ $0.1.time - $0.0.time == 3_600_000 }) else { throw FetchError.data }
        let temperatures = hours.compactMap(\.temp)
        let codes = Dictionary(grouping: hours.compactMap(\.code), by: { $0 })
        let code = codes.max { a, b in a.value.count == b.value.count ? a.key > b.key : a.value.count < b.value.count }?.key
        guard !temperatures.isEmpty || code != nil else { throw FetchError.data }
        return Day(code: code, min: temperatures.min(), max: temperatures.max(), hours: hours, provisional: provisional,
                   fetchedAt: Date().timeIntervalSince1970 * 1000)
    }

    func status() -> [String: Int] {
        ["ready": cachedCount, "pending": jobs.count, "failed": retries.count, "bytes": max(0, cachedBytes)]
    }

    func scanProgress() -> [String: Any] {
        let state = planner != nil ? "running" : scanTotal > 0 && scanDone == scanTotal ? "done" : paused ? "paused" : "idle"
        return ["state": state, "done": scanDone, "total": scanTotal, "remaining": max(0, scanTotal - scanDone), "skipped": 0]
    }

    func progress() -> [String: Any] {
        let total = counts.values.reduce(0, +)
        let done = filled.reduce(0) { $0 + (counts[$1] ?? 0) }
        let skippedCount = skipped.subtracting(filled).reduce(0) { $0 + (counts[$1] ?? 0) }
        let now = Date()
        let state: String
        var retryAt: Date?
        if !enabled { state = "disabled" }
        else if paused { state = "paused" }
        else if planner != nil { state = "preparing" }
        else if jobs.isEmpty { state = total > 0 ? "done" : "idle" }
        else if providerRetry > now { state = "rate_limit"; retryAt = providerRetry }
        else if !networkAvailable { state = "network" }
        else if backgroundSuspended || worker == nil { state = "interrupted" }
        else if requestStarted == nil && jobs.keys.allSatisfy({ (retries[$0]?.date ?? .distantPast) > now }) {
            state = "retry"; retryAt = jobs.keys.compactMap { retries[$0]?.date }.min()
        } else { state = "running" }
        var result: [String: Any] = ["state": state, "done": done, "total": total, "remaining": max(0, total - done - skippedCount), "skipped": skippedCount]
        if let retryAt { result["retryAt"] = retryAt.timeIntervalSince1970 * 1000 }
        return result
    }

    func diagnostics() -> [String: Any] {
        var value: [String: Any] = ["entries": log]
        if let requestStarted { value["requestMs"] = Date().timeIntervalSince(requestStarted) * 1000 }
        return value
    }

    private func record(_ message: String) {
        log.append([Date().timeIntervalSince1970 * 1000, message])
        if log.count > 80 { log.removeFirst(log.count - 80) }
    }
}
