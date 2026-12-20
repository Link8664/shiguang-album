import CoreLocation
import Foundation
import UIKit

@MainActor
final class MobileRouteBackfill {
    private struct Pair {
        let from: [Double]
        let to: [Double]
        var count = 1
    }

    private let roads: MobileOfflineRoads
    private let catalog: MobilePhotoCatalog
    private let defaults = UserDefaults.standard
    private let statusKey = "shiguang-walking-backfill"
    private var task: Task<Void, Never>?
    private var generation = 0
    private var currentID: Int?
    private var sequence = 8_000_000_000_000_000
    private var state = "idle"
    private var done = 0
    private var total = 0
    private var skipped = 0
    private var missingTiles = Set<String>()
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    init(roads: MobileOfflineRoads, catalog: MobilePhotoCatalog) {
        self.roads = roads
        self.catalog = catalog
        if let stored = defaults.dictionary(forKey: statusKey) {
            let previous = stored["state"] as? String ?? "idle"
            state = ["running", "preparing", "queued"].contains(previous) ? "interrupted" : previous
            done = stored["done"] as? Int ?? 0
            total = stored["total"] as? Int ?? 0
            skipped = stored["skipped"] as? Int ?? 0
            missingTiles = Set(stored["missingTiles"] as? [String] ?? [])
        }
    }

    var canResume: Bool { ["paused", "interrupted", "missing", "error"].contains(state) }

    func status() -> [String: Any] {
        ["state": state, "done": done, "total": total, "skipped": skipped,
         "remaining": max(0, total - done - skipped), "missingTiles": missingTiles.sorted()]
    }

    func start() async -> Bool {
        guard await catalog.access().allowed else { return false }
        if task != nil { return true }
        generation += 1
        let token = generation
        state = "preparing"
        persist()
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "拾光步行路线补全") { [weak self] in
            Task { @MainActor in self?.pause() }
        }
        task = Task { [weak self] in await self?.run(token: token) }
        return true
    }

    func pause() {
        generation += 1
        task?.cancel()
        task = nil
        if let currentID { roads.cancel(currentID) }
        currentID = nil
        if state == "running" || state == "preparing" || state == "queued" {
            state = "paused"
            persist()
        }
        endBackgroundTask()
    }

    func invalidate() {
        pause()
        state = "idle"
        done = 0
        total = 0
        skipped = 0
        missingTiles.removeAll()
        persist()
    }

    private func run(token: Int) async {
        defer {
            if token == generation {
                task = nil
                currentID = nil
                persist()
                endBackgroundTask()
            }
        }
        guard let items = try? await catalog.backfillLocations(), token == generation else {
            if token == generation { state = "error" }
            return
        }
        let pairs = await Task.detached(priority: .utility) { Self.makePairs(items) }.value
        guard token == generation, !Task.isCancelled else { return }
        done = 0
        skipped = 0
        total = pairs.reduce(0) { $0 + $1.count }
        missingTiles.removeAll()
        state = "running"
        let revision = roads.status()["revision"] as? String
        let installed = Set((roads.status()["tiles"] as? [[String: Any]] ?? []).compactMap { $0["name"] as? String })
        var indexInPairs = 0
        while indexInPairs < pairs.count {
            guard token == generation, !Task.isCancelled else { return }
            guard await catalog.access().allowed else { state = "interrupted"; return }
            guard revision == roads.status()["revision"] as? String else { state = "interrupted"; return }
            let pair = pairs[indexInPairs]
            indexInPairs += 1
            let needed = [Self.tile(pair.from), Self.tile(pair.to)].filter { !installed.contains($0) }
            if !needed.isEmpty {
                missingTiles.formUnion(needed)
                persist()
                continue
            }
            sequence += 1
            let id = sequence
            currentID = id
            do {
                var reply = try roads.submit(["id": id, "profile": "foot", "from": pair.from, "to": pair.to])
                let deadline = Date().addingTimeInterval(28)
                while reply.status == "pending", Date() < deadline, token == generation, !Task.isCancelled {
                    try await Task.sleep(for: .milliseconds(300))
                    reply = roads.result(id)
                }
                guard token == generation, !Task.isCancelled else { roads.cancel(id); return }
                if reply.status == "ready" { done += pair.count }
                else if reply.status == "missing" {
                    missingTiles.formUnion(reply.missing ?? [])
                } else {
                    if reply.status == "pending" { roads.cancel(id) }
                    skipped += pair.count
                }
            } catch {
                if token != generation || Task.isCancelled { return }
                skipped += pair.count
            }
            currentID = nil
            persist()
            try? await Task.sleep(for: .milliseconds(60))
        }
        state = missingTiles.isEmpty ? "done" : "missing"
    }

    nonisolated private static func makePairs(_ photos: [MobilePhotoEntry]) -> [Pair] {
        let points = photos.filter { $0.status == "gps" && $0.lat != nil && $0.lng != nil }
            .sorted { $0.takenAt < $1.takenAt }
        var pairs: [Pair] = []
        var occurrences: [String: Int] = [:]
        for (first, second) in zip(points, points.dropFirst()) {
            let from = [first.lat!, first.lng!]
            let to = [second.lat!, second.lng!]
            let distance = CLLocation(latitude: from[0], longitude: from[1]).distance(from: CLLocation(latitude: to[0], longitude: to[1]))
            guard (50...50_000).contains(distance), distance <= 15_000 || second.takenAt - first.takenAt <= 43_200_000 else { continue }
            let key = String(format: "%.6f,%.6f>%.6f,%.6f", from[0], from[1], to[0], to[1])
            if let index = occurrences[key] { pairs[index].count += 1 }
            else { occurrences[key] = pairs.count; pairs.append(Pair(from: from, to: to)) }
        }
        return pairs
    }

    nonisolated private static func tile(_ point: [Double]) -> String {
        let latitude = Int(floor(max(-89.999999, min(89.999999, point[0])) / 5)) * 5
        let longitude = Int(floor(max(-179.999999, min(179.999999, point[1])) / 5)) * 5
        return "\(longitude < 0 ? "W" : "E")\(abs(longitude))_\(latitude < 0 ? "S" : "N")\(abs(latitude)).rd5"
    }

    private func persist() { defaults.set(status(), forKey: statusKey) }

    private func endBackgroundTask() {
        if backgroundTask != .invalid { UIApplication.shared.endBackgroundTask(backgroundTask); backgroundTask = .invalid }
    }
}
