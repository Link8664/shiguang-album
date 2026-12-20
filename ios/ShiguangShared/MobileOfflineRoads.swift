import CryptoKit
import Foundation
import SQLite3
#if canImport(ShiguangBRouter)
@preconcurrency import ShiguangBRouter
#endif

private let maxRoadTileBytes: Int64 = 512 * 1024 * 1024

private enum RoadStorageError: LocalizedError {
    case invalidTile, tooLarge, download(Int), io(String)

    var errorDescription: String? {
        switch self {
        case .invalidTile: return "路网文件损坏或版本不匹配，需要 BRouter 版本 11"
        case .tooLarge: return "路网文件超过大小限制"
        case .download(let status): return "下载服务返回 \(status)"
        case .io(let message): return message
        }
    }
}

private final class RoadCancellation: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false

    var cancelled: Bool {
        lock.lock(); defer { lock.unlock() }
        return value
    }

    func cancel() { lock.lock(); value = true; lock.unlock() }
}

private final class RoadTileDownload: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let destination: URL
    private let progress: (Int64, Int64) -> Void
    private let finished: (Result<Void, Error>) -> Void
    private var session: URLSession?
    private var task: URLSessionDownloadTask?
    private var outcome: Result<Void, Error>?

    init(destination: URL, progress: @escaping (Int64, Int64) -> Void, finished: @escaping (Result<Void, Error>) -> Void) {
        self.destination = destination
        self.progress = progress
        self.finished = finished
    }

    func start(_ url: URL) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 30 * 60
        configuration.httpAdditionalHeaders = ["Accept-Encoding": "identity"]
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        let task = session.downloadTask(with: url)
        self.session = session
        self.task = task
        task.resume()
    }

    func cancel() { task?.cancel() }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        if totalBytesWritten > maxRoadTileBytes || totalBytesExpectedToWrite > maxRoadTileBytes {
            outcome = .failure(RoadStorageError.tooLarge)
            downloadTask.cancel()
        } else { progress(totalBytesWritten, max(0, totalBytesExpectedToWrite)) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        if case .failure = outcome { return }
        guard let response = downloadTask.response as? HTTPURLResponse, response.statusCode == 200 else {
            outcome = .failure(RoadStorageError.download((downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0))
            return
        }
        do {
            let size = Int64(try location.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
            guard size <= maxRoadTileBytes else { throw RoadStorageError.tooLarge }
            guard size >= 200 else { throw RoadStorageError.invalidTile }
            try FileManager.default.moveItem(at: location, to: destination)
            outcome = .success(())
        } catch { outcome = .failure(error) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        finished(outcome ?? .failure(error ?? RoadStorageError.io("路网下载失败")))
        session.finishTasksAndInvalidate()
    }
}

private final class RoadCacheDatabase {
    private var db: OpaquePointer?
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    private var writes = 0

    init(url: URL) {
        guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else {
            sqlite3_close(db); db = nil; return
        }
        sqlite3_busy_timeout(db, 2000)
        execute("PRAGMA journal_mode=WAL")
        execute("CREATE TABLE IF NOT EXISTS routes (route_key TEXT NOT NULL, revision TEXT NOT NULL, value BLOB NOT NULL, expires INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(route_key, revision))")
        execute("CREATE INDEX IF NOT EXISTS route_updated ON routes(updated)")
    }

    deinit { sqlite3_close(db) }

    private func execute(_ sql: String) {
        guard let db else { return }
        sqlite3_exec(db, sql, nil, nil, nil)
    }

    private func statement(_ sql: String) -> OpaquePointer? {
        guard let db else { return nil }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return nil }
        return statement
    }

    private var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    func get(_ key: String, revision: String) -> Data? {
        guard let statement = statement("SELECT value FROM routes WHERE route_key=? AND revision=? AND (expires=0 OR expires>?)") else { return nil }
        defer { sqlite3_finalize(statement) }
        sqlite3_bind_text(statement, 1, key, -1, transient)
        sqlite3_bind_text(statement, 2, revision, -1, transient)
        sqlite3_bind_int64(statement, 3, now)
        guard sqlite3_step(statement) == SQLITE_ROW, let bytes = sqlite3_column_blob(statement, 0) else { return nil }
        return Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
    }

    func put(_ key: String, revision: String, data: Data, expiresIn: TimeInterval?) {
        guard let statement = statement("INSERT OR REPLACE INTO routes VALUES (?, ?, ?, ?, ?)") else { return }
        sqlite3_bind_text(statement, 1, key, -1, transient)
        sqlite3_bind_text(statement, 2, revision, -1, transient)
        _ = data.withUnsafeBytes { sqlite3_bind_blob(statement, 3, $0.baseAddress, Int32(data.count), transient) }
        sqlite3_bind_int64(statement, 4, expiresIn.map { now + Int64($0 * 1000) } ?? 0)
        sqlite3_bind_int64(statement, 5, now)
        sqlite3_step(statement)
        sqlite3_finalize(statement)
        writes += 1
        if writes % 128 == 0 {
            execute("DELETE FROM routes WHERE expires>0 AND expires<=\(now)")
            execute("DELETE FROM routes WHERE rowid IN (SELECT rowid FROM routes ORDER BY updated DESC LIMIT -1 OFFSET 24000)")
        }
    }

    func status(revision: String) -> [String: Int64] {
        guard let statement = statement("SELECT COUNT(*), COALESCE(SUM(LENGTH(value)),0) FROM routes WHERE revision=? AND (expires=0 OR expires>?)") else { return ["count": 0, "bytes": 0] }
        defer { sqlite3_finalize(statement) }
        sqlite3_bind_text(statement, 1, revision, -1, transient)
        sqlite3_bind_int64(statement, 2, now)
        guard sqlite3_step(statement) == SQLITE_ROW else { return ["count": 0, "bytes": 0] }
        return ["count": sqlite3_column_int64(statement, 0), "bytes": sqlite3_column_int64(statement, 1)]
    }

    func clear() { execute("DELETE FROM routes"); execute("PRAGMA wal_checkpoint(TRUNCATE)") }
}

/// Owns the same five-degree BRouter road files and route-result cache as Android.
@MainActor
final class MobileOfflineRoads {
    struct Reply: Codable {
        var id: Int?
        let status: String
        var points: [[Double]]? = nil
        var distanceMeters: Double? = nil
        var cached: Bool? = nil
        var missing: [String]? = nil
        var message: String? = nil
    }

    struct CacheReply: Codable {
        let revision: String
        let routes: [Reply?]
    }

    private struct Tile {
        let name: String
        let bytes: Int64
        let updatedAt: Int64

        var json: [String: Any] { ["name": name, "bytes": bytes, "updatedAt": updatedAt] }
    }

    private final class Transfer {
        let id = UUID()
        let tile: String
        let source: URL?
        let flag = RoadCancellation()
        var status = "queued"
        var loaded: Int64 = 0
        var total: Int64 = 0
        var message: String?
        var downloader: RoadTileDownload?

        init(tile: String, source: URL? = nil) { self.tile = tile; self.source = source }
        var active: Bool { ["queued", "downloading", "importing"].contains(status) }
        var json: [String: Any] {
            var data: [String: Any] = ["tile": tile, "status": status, "loaded": loaded, "total": total]
            if let message { data["message"] = message }
            return data
        }

        func cancel() {
            flag.cancel()
            downloader?.cancel()
            status = "cancelled"
        }
    }

    private struct Request {
        let id: Int
        let from: [Double]
        let to: [Double]
        let profile: String

        var key: String {
            let locale = Locale(identifier: "en_US_POSIX")
            return String(format: "%.5f,%.5f;%.5f,%.5f;%@", locale: locale, from[0], from[1], to[0], to[1], profile)
        }
    }

    private final class Calculation {
        let request: Request
        let token = UUID()
        let flag = RoadCancellation()
        var reply: Reply
        #if canImport(ShiguangBRouter)
        let engine = SGRoadCalculation()
        #endif

        init(request: Request) { self.request = request; reply = Reply(id: request.id, status: "pending") }

        func cancel() {
            flag.cancel()
            #if canImport(ShiguangBRouter)
            engine.cancel()
            #endif
            reply = Reply(id: request.id, status: "unavailable", message: "路线计算已取消")
        }
    }

    private let segments: URL
    private let profiles: URL
    private let epochURL: URL
    private let cache: RoadCacheDatabase
    private let transferQueue = DispatchQueue(label: "shiguang.road.transfer", qos: .utility)
    private let routeQueue = DispatchQueue(label: "shiguang.road.routing", qos: .userInitiated)
    private var epoch: String
    private var storageReady = false
    private var transfers: [String: Transfer] = [:]
    private var transferOrder: [String] = []
    private var pendingTransfers: [Transfer] = []
    private var activeTransfer: UUID?
    private var calculations: [Int: Calculation] = [:]
    private var calculationOrder: [Int] = []

    init(root: URL? = nil, profiles: URL? = nil) {
        let root = root ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("offline-roads", isDirectory: true)
        segments = root.appendingPathComponent("segments4", isDirectory: true)
        self.profiles = profiles ?? Bundle.main.bundleURL.appendingPathComponent("BRouterProfiles", isDirectory: true)
        epochURL = root.appendingPathComponent("revision.txt")
        try? FileManager.default.createDirectory(at: segments, withIntermediateDirectories: true)
        var excludedRoot = root
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        try? excludedRoot.setResourceValues(values)
        epoch = (try? String(contentsOf: epochURL, encoding: .utf8)) ?? UUID().uuidString
        try? epoch.write(to: epochURL, atomically: true, encoding: .utf8)
        cache = RoadCacheDatabase(url: root.appendingPathComponent("offline-route-cache.db"))
        var directory: ObjCBool = false
        storageReady = FileManager.default.fileExists(atPath: segments.path, isDirectory: &directory) && directory.boolValue
        // A terminated transfer may leave an incomplete temporary file. It is never an installed tile.
        if let files = try? FileManager.default.contentsOfDirectory(at: segments, includingPropertiesForKeys: nil) {
            for file in files where file.lastPathComponent.hasPrefix(".shiguang-") {
                try? FileManager.default.removeItem(at: file)
            }
        }
    }

    private var available: Bool {
        #if canImport(ShiguangBRouter)
        return storageReady && ["lookups.dat", "car-vario.brf", "hiking-mountain.brf"].allSatisfy {
            FileManager.default.fileExists(atPath: profiles.appendingPathComponent($0).path)
        }
        #else
        return false
        #endif
    }

    func status() -> [String: Any] {
        let tiles = installedTiles()
        let revision = revision(tiles)
        var result: [String: Any] = ["available": available, "provider": "brouter", "tiles": tiles.map(\.json),
            "jobs": transferOrder.compactMap { transfers[$0]?.json }, "cache": cache.status(revision: revision), "revision": revision]
        if !available { result["message"] = "离线路由引擎或路由配置暂不可用" }
        return result
    }

    func download(_ tile: String) throws {
        try requireTile(tile)
        guard storageReady else { throw RoadStorageError.io("路网存储目录不可用") }
        if transfers[tile]?.active == true { return }
        let target = segments.appendingPathComponent(tile)
        if Self.validHeader(target) {
            let job = Transfer(tile: tile)
            job.status = "done"
            job.loaded = Int64((try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
            job.total = job.loaded
            record(job)
            return
        }
        enqueue(Transfer(tile: tile))
    }

    func cancelDownload(_ tile: String) throws {
        try requireTile(tile)
        if let job = transfers[tile], job.active { job.cancel() }
    }

    func importFiles(_ urls: [URL]) {
        for url in urls.prefix(64) {
            let tile = url.lastPathComponent
            guard Self.validTile(tile) else {
                let job = Transfer(tile: "invalid.rd5")
                job.status = "error"
                job.message = "文件名不是合法的 5°×5° BRouter 路网"
                record(job)
                continue
            }
            if transfers[tile]?.active != true { enqueue(Transfer(tile: tile, source: url)) }
        }
    }

    func delete(_ tile: String) throws -> Bool {
        try cancelDownload(tile)
        let url = segments.appendingPathComponent(tile)
        guard FileManager.default.fileExists(atPath: url.path) else { return false }
        try FileManager.default.removeItem(at: url)
        invalidateResults()
        return true
    }

    func clearCache() { invalidateResults() }

    func submit(_ payload: [String: Any]) throws -> Reply {
        guard let id = payload["id"] as? Int, id > 0, id <= 9_007_199_254_740_991,
              let from = Self.coordinate(payload["from"]), let to = Self.coordinate(payload["to"]) else { throw MobileCatalogError.invalid }
        let profile = payload["profile"] as? String ?? "car"
        guard ["foot", "car"].contains(profile), (1...100_000).contains(Self.distance(from, to)) else { throw MobileCatalogError.invalid }
        let request = Request(id: id, from: from, to: to, profile: profile)
        if let previous = calculations[id] {
            return previous.request.key == request.key ? previous.reply : Reply(id: id, status: "unavailable", message: "路线编号已被使用")
        }
        let revision = revision()
        if let cached = cachedReply(request, revision: revision) {
            let work = Calculation(request: request)
            work.reply = cached; record(work)
            return cached
        }
        let missing = missingTiles(from: from, to: to)
        if !missing.isEmpty { return Reply(id: id, status: "missing", missing: missing) }
        guard available else { return Reply(id: id, status: "unavailable", message: "离线路由引擎或路由配置暂不可用") }
        guard calculations.values.filter({ $0.reply.status == "pending" }).count < 64 else {
            return Reply(id: id, status: "unavailable", message: "离线路线计算任务过多")
        }
        let work = Calculation(request: request)
        record(work)
        #if canImport(ShiguangBRouter)
        let engine = work.engine, flag = work.flag, token = work.token
        let segmentsPath = segments.path, profilesPath = profiles.path
        routeQueue.async { [weak self] in
            guard !flag.cancelled else { return }
            let raw = autoreleasepool {
                engine.calculate(segments: segmentsPath, profiles: profilesPath, mode: profile,
                                 fromLatitude: from[0], fromLongitude: from[1], toLatitude: to[0], toLongitude: to[1])
            }
            Task { @MainActor in self?.completeRoute(id: id, token: token, raw: raw, revision: revision) }
        }
        #endif
        return work.reply
    }

    func result(_ id: Int) -> Reply { calculations[id]?.reply ?? Reply(id: id, status: "unavailable", message: "路线请求已过期") }

    func cancel(_ id: Int) {
        if let work = calculations[id], work.reply.status == "pending" { work.cancel() }
    }

    func cached(_ payload: [String: Any]) throws -> CacheReply {
        guard let profile = payload["profile"] as? String, ["foot", "car"].contains(profile),
              let pairs = payload["pairs"] as? [[[Double]]], pairs.count <= 48 else { throw MobileCatalogError.invalid }
        let revision = revision()
        guard payload["revision"] as? String == revision else { return CacheReply(revision: revision, routes: []) }
        let routes = try pairs.enumerated().map { index, pair -> Reply? in
            guard pair.count == 2, let from = Self.coordinate(pair[0]), let to = Self.coordinate(pair[1]) else { throw MobileCatalogError.invalid }
            return cachedReply(Request(id: index + 1, from: from, to: to, profile: profile), revision: revision)
        }
        return CacheReply(revision: revision, routes: routes)
    }

    private func record(_ work: Calculation) {
        calculations[work.request.id] = work
        calculationOrder.append(work.request.id)
        while calculations.count > 64, let index = calculationOrder.firstIndex(where: { calculations[$0]?.reply.status != "pending" }) {
            calculations.removeValue(forKey: calculationOrder.remove(at: index))
        }
    }

    private func completeRoute(id: Int, token: UUID, raw: String, revision: String) {
        guard let work = calculations[id], work.token == token, !work.flag.cancelled else { return }
        guard self.revision() == revision else {
            work.reply = Reply(id: id, status: "unavailable", message: "离线路网已变化，请重新计算")
            return
        }
        var reply = (try? JSONDecoder().decode(Reply.self, from: Data(raw.utf8))) ?? Reply(id: id, status: "unavailable", message: "路线结果编码失败")
        reply.id = id
        if reply.status == "ready" || reply.status == "unavailable" {
            reply.cached = false
            if let data = try? JSONEncoder().encode(reply) {
                cache.put(work.request.key, revision: revision, data: data, expiresIn: reply.status == "ready" ? nil : 3600)
            }
        }
        work.reply = reply
    }

    private func cachedReply(_ request: Request, revision: String) -> Reply? {
        guard let data = cache.get(request.key, revision: revision), var reply = try? JSONDecoder().decode(Reply.self, from: data) else { return nil }
        reply.id = request.id; reply.cached = true
        return reply
    }

    private func invalidateResults() {
        for work in calculations.values where work.reply.status == "pending" { work.cancel() }
        calculations.removeAll(); calculationOrder.removeAll()
        epoch = UUID().uuidString
        try? epoch.write(to: epochURL, atomically: true, encoding: .utf8)
        cache.clear()
    }

    private func record(_ job: Transfer) {
        transfers[job.tile] = job
        transferOrder.removeAll { $0 == job.tile }
        transferOrder.append(job.tile)
        while transfers.count > 64, let index = transferOrder.firstIndex(where: { transfers[$0]?.active != true }) {
            transfers.removeValue(forKey: transferOrder.remove(at: index))
        }
    }

    private func enqueue(_ job: Transfer) {
        record(job)
        pendingTransfers.append(job)
        startNextTransfer()
    }

    private func startNextTransfer() {
        guard activeTransfer == nil else { return }
        while let job = pendingTransfers.first {
            pendingTransfers.removeFirst()
            guard !job.flag.cancelled, transfers[job.tile]?.id == job.id else { continue }
            activeTransfer = job.id
            let temporary = segments.appendingPathComponent(".shiguang-\(job.id.uuidString).rd5")
            let tile = job.tile, id = job.id, flag = job.flag
            job.status = job.source == nil ? "downloading" : "importing"
            if let source = job.source {
                transferQueue.async { [weak self] in
                    let result = Result {
                        try Self.copyImport(source, to: temporary, flag: flag) { loaded, total in
                            Task { @MainActor in self?.progress(tile: tile, id: id, loaded: loaded, total: total) }
                        }
                        try Self.validateTile(temporary)
                    }
                    Task { @MainActor in self?.finish(tile: tile, id: id, temporary: temporary, result: result) }
                }
            } else if let source = URL(string: "https://brouter.de/brouter/segments4/\(tile)") {
                let downloader = RoadTileDownload(destination: temporary, progress: { [weak self] loaded, total in
                    Task { @MainActor in self?.progress(tile: tile, id: id, loaded: loaded, total: total) }
                }, finished: { [weak self] result in
                    Task { @MainActor in self?.validateDownload(tile: tile, id: id, flag: flag, temporary: temporary, result: result) }
                })
                job.downloader = downloader
                downloader.start(source)
            }
            return
        }
    }

    private func progress(tile: String, id: UUID, loaded: Int64, total: Int64) {
        guard let job = transfers[tile], job.id == id, job.active else { return }
        job.loaded = loaded; job.total = total
    }

    private func validateDownload(tile: String, id: UUID, flag: RoadCancellation, temporary: URL, result: Result<Void, Error>) {
        if flag.cancelled {
            finish(tile: tile, id: id, temporary: temporary, result: result)
            return
        }
        if case .failure = result {
            finish(tile: tile, id: id, temporary: temporary, result: result)
            return
        }
        transferQueue.async { [weak self] in
            let validated = Result { try Self.validateTile(temporary) }
            Task { @MainActor in self?.finish(tile: tile, id: id, temporary: temporary, result: validated) }
        }
    }

    private func finish(tile: String, id: UUID, temporary: URL, result: Result<Void, Error>) {
        defer {
            try? FileManager.default.removeItem(at: temporary)
            if activeTransfer == id { activeTransfer = nil; startNextTransfer() }
        }
        guard let job = transfers[tile], job.id == id else { return }
        job.downloader = nil
        guard !job.flag.cancelled else { job.status = "cancelled"; return }
        do {
            try result.get()
            let target = segments.appendingPathComponent(tile)
            if FileManager.default.fileExists(atPath: target.path) {
                _ = try FileManager.default.replaceItemAt(target, withItemAt: temporary)
            } else { try FileManager.default.moveItem(at: temporary, to: target) }
            job.loaded = Int64((try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
            job.total = job.loaded; job.status = "done"
            invalidateResults()
        } catch {
            job.status = "error"
            if let failure = error as? RoadStorageError { job.message = failure.errorDescription }
            else if let network = error as? URLError {
                switch network.code {
                case .notConnectedToInternet, .networkConnectionLost: job.message = "网络连接中断，请连接网络后重试"
                case .timedOut: job.message = "路网下载超时，请重试"
                case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed: job.message = "暂时无法连接 BRouter 下载服务"
                default: job.message = "路网下载失败 (\(network.errorCode))"
                }
            } else { job.message = "路网操作失败 (\((error as NSError).code))" }
        }
    }

    nonisolated private static func copyImport(_ source: URL, to target: URL, flag: RoadCancellation, progress: (Int64, Int64) -> Void) throws {
        let access = source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        var coordinationError: NSError?
        var readError: Error?
        NSFileCoordinator().coordinate(readingItemAt: source, options: .withoutChanges, error: &coordinationError) { url in
            do {
                let total = Int64(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
                guard total <= maxRoadTileBytes else { throw RoadStorageError.tooLarge }
                guard FileManager.default.createFile(atPath: target.path, contents: nil) else { throw RoadStorageError.io("无法创建路网临时文件") }
                let input = try FileHandle(forReadingFrom: url)
                let output = try FileHandle(forWritingTo: target)
                defer { try? input.close(); try? output.close() }
                var loaded: Int64 = 0
                while let data = try input.read(upToCount: 256 * 1024), !data.isEmpty {
                    guard !flag.cancelled else { throw CancellationError() }
                    loaded += Int64(data.count)
                    guard loaded <= maxRoadTileBytes else { throw RoadStorageError.tooLarge }
                    try output.write(contentsOf: data)
                    progress(loaded, total)
                }
                try output.synchronize()
            } catch { readError = error }
        }
        if let coordinationError { throw coordinationError }
        if let readError { throw readError }
        if flag.cancelled { throw CancellationError() }
    }

    nonisolated private static func validateTile(_ url: URL) throws {
        guard validHeader(url) else { throw RoadStorageError.invalidTile }
        #if canImport(ShiguangBRouter)
        if let error = autoreleasepool(invoking: { SGRoadCalculation.validate(tile: url.path) }) { throw RoadStorageError.io(error) }
        #else
        throw RoadStorageError.io("离线路由引擎暂不可用")
        #endif
    }

    nonisolated private static func validHeader(_ url: URL) -> Bool {
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              size >= 200, Int64(size) <= maxRoadTileBytes,
              let file = try? FileHandle(forReadingFrom: url) else { return false }
        defer { try? file.close() }
        guard let data = try? file.read(upToCount: 200), data.count == 200 else { return false }
        var previous: UInt64 = 200
        let bytes = Array(data)
        for offset in stride(from: 0, to: 200, by: 8) {
            let value = bytes[offset..<(offset + 8)].reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
            if offset == 0, (value >> 48) != 11 { return false }
            let index = value & 0x0000ffffffffffff
            guard index >= previous, index <= UInt64(size) else { return false }
            previous = index
        }
        return true
    }

    private func installedTiles() -> [Tile] {
        let files = (try? FileManager.default.contentsOfDirectory(at: segments, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey])) ?? []
        return files.compactMap { url in
            guard Self.validTile(url.lastPathComponent), let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]), values.isRegularFile == true else { return nil }
            return Tile(name: url.lastPathComponent, bytes: Int64(values.fileSize ?? 0), updatedAt: Int64((values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000))
        }.sorted { $0.name < $1.name }
    }

    private func revision(_ supplied: [Tile]? = nil) -> String {
        let signature = (["brouter-1.7.10/lookup-11", epoch] + (supplied ?? installedTiles()).map { "\($0.name):\($0.bytes):\($0.updatedAt)" }).joined(separator: "|")
        return SHA256.hash(data: Data(signature.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
    }

    private func requireTile(_ tile: String) throws {
        guard Self.validTile(tile) else { throw MobileCatalogError.invalid }
    }

    nonisolated private static func validTile(_ tile: String) -> Bool {
        guard tile.range(of: #"^[EW](0|[1-9][0-9]{0,2})_[NS](0|[1-9][0-9]?)\.rd5$"#, options: .regularExpression) != nil else { return false }
        let components = tile.dropLast(4).split(separator: "_")
        guard components.count == 2, let lon = Int(components[0].dropFirst()), let lat = Int(components[1].dropFirst()),
              lon % 5 == 0, lat % 5 == 0, lon <= 180, lat <= 90 else { return false }
        return !(components[0].first == "E" && lon == 180) && !(components[0].first == "W" && lon == 0) &&
            !(components[1].first == "N" && lat == 90) && !(components[1].first == "S" && lat == 0)
    }

    private func missingTiles(from: [Double], to: [Double]) -> [String] {
        let samples = max(1, Int(ceil(Self.distance(from, to) / 25_000)))
        let delta = Self.wrapLongitude(to[1] - from[1])
        var seen = Set<String>(), missing: [String] = []
        for index in 0...samples {
            let fraction = Double(index) / Double(samples)
            let latitude = from[0] + (to[0] - from[0]) * fraction
            let longitude = Self.wrapLongitude(from[1] + delta * fraction)
            let west = Int(floor(min(179.999999, max(-180, longitude)) / 5)) * 5
            let south = Int(floor(min(89.999999, max(-90, latitude)) / 5)) * 5
            let name = "\(west < 0 ? "W" : "E")\(abs(west))_\(south < 0 ? "S" : "N")\(abs(south)).rd5"
            if seen.insert(name).inserted && !Self.validHeader(segments.appendingPathComponent(name)) { missing.append(name) }
        }
        return missing
    }

    private static func coordinate(_ raw: Any?) -> [Double]? {
        guard let point = raw as? [Double], point.count == 2, point.allSatisfy(\.isFinite), abs(point[0]) <= 90, abs(point[1]) <= 180 else { return nil }
        return point
    }

    private static func wrapLongitude(_ longitude: Double) -> Double {
        let value = (longitude + 180).truncatingRemainder(dividingBy: 360)
        return (value < 0 ? value + 360 : value) - 180
    }

    private static func distance(_ from: [Double], _ to: [Double]) -> Double {
        let radians = Double.pi / 180
        let first = from[0] * radians, second = to[0] * radians
        let a = pow(sin((second - first) / 2), 2) + cos(first) * cos(second) * pow(sin(wrapLongitude(to[1] - from[1]) * radians / 2), 2)
        return 12_742_000 * asin(sqrt(min(1, max(0, a))))
    }
}
