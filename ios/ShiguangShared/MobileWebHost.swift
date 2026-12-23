import CoreHaptics
import CoreLocation
import Foundation
import Network
import Photos
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// Tactile feedback engine using Apple CoreHaptics (Taptic Engine) with UIImpactFeedbackGenerator fallback.
/// Mirrors Android's card gestures and distance/duration-synchronized trail haptics.
@MainActor
final class MobileHaptics {
    private let defaults = UserDefaults.standard
    private var engine: CHHapticEngine?
    private var activePlayer: CHHapticPatternPlayer?
    private var cardsEnabled: Bool
    private var trailEnabled: Bool
    private var lastCardCue = ""
    private var lastCardCueAt: TimeInterval = 0

    init() {
        cardsEnabled = defaults.object(forKey: "shiguang-haptics-cards") as? Bool ?? true
        trailEnabled = defaults.object(forKey: "shiguang-haptics-trail") as? Bool ?? true
        prepareEngine()
    }

    func setCardsEnabled(_ enabled: Bool) {
        cardsEnabled = enabled
        defaults.set(enabled, forKey: "shiguang-haptics-cards")
    }

    func setTrailEnabled(_ enabled: Bool) {
        trailEnabled = enabled
        defaults.set(enabled, forKey: "shiguang-haptics-trail")
        if !enabled { cancelTrail() }
    }

    func playCardCue(_ cue: String) {
        guard cardsEnabled, !cue.isEmpty else { return }
        let now = ProcessInfo.processInfo.systemUptime
        if cue == lastCardCue, now - lastCardCueAt < 0.035 { return }
        lastCardCue = cue
        lastCardCueAt = now

        if let events = cardEvents(for: cue), playPattern(events: events, curves: []) { return }
        let style: UIImpactFeedbackGenerator.FeedbackStyle
        switch cue {
        case "card-swipe", "pinch-threshold": style = .light
        case "pull-threshold": style = .rigid
        default: style = .medium
        }
        let generator = UIImpactFeedbackGenerator(style: style)
        generator.prepare()
        generator.impactOccurred(intensity: cue == "card-swipe" ? 0.65 : 0.85)
    }

    func playTrailMove(distanceMeters: Double, durationMs: Int, kind: String) {
        guard trailEnabled else { return }
        let dist = distanceMeters.isFinite && distanceMeters > 0 ? distanceMeters : 0
        let dur = max(0, min(6000, durationMs))
        let transfer = kind == "transfer" || dist >= 5_000

        if let (events, curves) = trailEvents(distance: dist, durationMs: dur, transfer: transfer),
           playPattern(events: events, curves: curves) {
            return
        }
        let generator = UIImpactFeedbackGenerator(style: transfer ? .medium : .light)
        generator.prepare()
        generator.impactOccurred(intensity: transfer ? 0.85 : 0.6)
    }

    func cancelTrail() {
        try? activePlayer?.stop(atTime: CHHapticTimeImmediate)
        activePlayer = nil
    }

    private func prepareEngine() {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
        do {
            let hapticEngine = try CHHapticEngine()
            hapticEngine.playsHapticsOnly = true
            hapticEngine.resetHandler = { [weak self] in
                Task { @MainActor in try? self?.engine?.start() }
            }
            hapticEngine.stoppedHandler = { [weak self] _ in
                Task { @MainActor in self?.activePlayer = nil }
            }
            try hapticEngine.start()
            engine = hapticEngine
        } catch {
            engine = nil
        }
    }

    private func playPattern(events: [CHHapticEvent], curves: [CHHapticParameterCurve]) -> Bool {
        guard !events.isEmpty else { return false }
        if engine == nil { prepareEngine() }
        guard let engine else { return false }
        do {
            try engine.start()
            let pattern = try CHHapticPattern(events: events, parameterCurves: curves)
            let player = try engine.makePlayer(with: pattern)
            try? activePlayer?.stop(atTime: CHHapticTimeImmediate)
            try player.start(atTime: CHHapticTimeImmediate)
            activePlayer = player
            return true
        } catch {
            return false
        }
    }

    private func transient(at time: TimeInterval, intensity: Float, sharpness: Float) -> CHHapticEvent {
        CHHapticEvent(
            eventType: .hapticTransient,
            parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: max(0.05, min(1, intensity))),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: max(0.05, min(1, sharpness))),
            ],
            relativeTime: max(0, time))
    }

    private func cardEvents(for cue: String) -> [CHHapticEvent]? {
        switch cue {
        case "card-swipe":
            return [transient(at: 0, intensity: 0.52, sharpness: 0.80)]
        case "pull-threshold":
            return [transient(at: 0, intensity: 0.68, sharpness: 0.72)]
        case "card-refresh":
            return [
                transient(at: 0.000, intensity: 0.44, sharpness: 0.72),
                transient(at: 0.044, intensity: 0.62, sharpness: 0.82),
                transient(at: 0.092, intensity: 0.82, sharpness: 0.48),
            ]
        case "pinch-threshold":
            return [transient(at: 0, intensity: 0.64, sharpness: 0.76)]
        case "pinch-open":
            return [
                transient(at: 0.000, intensity: 0.54, sharpness: 0.42),
                transient(at: 0.046, intensity: 0.82, sharpness: 0.74),
            ]
        case "card-shred":
            return [
                transient(at: 0.000, intensity: 0.78, sharpness: 0.88),
                transient(at: 0.034, intensity: 0.66, sharpness: 0.94),
                transient(at: 0.068, intensity: 0.86, sharpness: 0.78),
                transient(at: 0.104, intensity: 0.62, sharpness: 0.96),
                transient(at: 0.140, intensity: 0.88, sharpness: 0.74),
                transient(at: 0.178, intensity: 0.68, sharpness: 0.86),
                transient(at: 0.214, intensity: 0.48, sharpness: 0.68),
                transient(at: 0.256, intensity: 0.32, sharpness: 0.36),
            ]
        default:
            return nil
        }
    }

    private func trailEvents(distance: Double, durationMs: Int, transfer: Bool) -> ([CHHapticEvent], [CHHapticParameterCurve])? {
        // 1. Micro / stationary step (< 15m)
        if distance < 15 && !transfer {
            return ([transient(at: 0, intensity: 0.42, sharpness: 0.78)], [])
        }
        // 2. Cross-city transfer (>= 5km): smooth rising continuous glide + grounded landing
        if transfer {
            let km = max(1.0, distance / 1000.0)
            var budget = 0.25 + min(0.35, log10(km + 1.0) * 0.145)
            if durationMs > 0 { budget = min(budget, max(0.18, Double(durationMs) / 1000.0 - 0.03)) }
            let glideDur = max(0.12, min(0.56, budget - 0.045))
            let peak = Float(min(0.76, 0.58 + log10(km + 1.0) * 0.07))
            let glide = CHHapticEvent(
                eventType: .hapticContinuous,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: peak),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.45),
                ],
                relativeTime: 0,
                duration: glideDur)
            let intensityCurve = CHHapticParameterCurve(
                parameterID: .hapticIntensityControl,
                controlPoints: [
                    .init(relativeTime: 0, value: 0.08),
                    .init(relativeTime: glideDur * 0.35, value: 0.65),
                    .init(relativeTime: glideDur * 0.72, value: 0.95),
                    .init(relativeTime: glideDur, value: 0.05),
                ],
                relativeTime: 0)
            let sharpnessCurve = CHHapticParameterCurve(
                parameterID: .hapticSharpnessControl,
                controlPoints: [
                    .init(relativeTime: 0, value: -0.22),
                    .init(relativeTime: glideDur * 0.5, value: 0.05),
                    .init(relativeTime: glideDur, value: 0.28),
                ],
                relativeTime: 0)
            let land = transient(at: glideDur + 0.018, intensity: 0.84, sharpness: 0.48)
            return ([glide, land], [intensityCurve, sharpnessCurve])
        }
        // 3. Short snappy hop (< 350m or fast <= 340ms)
        if distance < 350 || (durationMs > 0 && durationMs <= 340) {
            let gap = durationMs > 0 ? max(0.028, min(0.058, Double(durationMs) / 4000.0)) : 0.036
            return ([
                transient(at: 0, intensity: 0.52, sharpness: 0.84),
                transient(at: gap + 0.016, intensity: 0.74, sharpness: 0.50),
            ], [])
        }
        // 4. Short-to-medium road (350m..1400m): nimble watch-crown micro-taps + landing
        if distance < 1_400 {
            let ratio = max(0, min(1, (distance - 350) / 1_050))
            let effective = durationMs > 0 ? max(0.18, min(0.90, Double(durationMs) / 1000.0 - 0.036)) : (0.22 + ratio * 0.32)
            let cadence = 0.056 + ratio * 0.018
            let count = max(2, min(7, Int((effective - 0.03) / cadence)))
            let stride = max(0.044, (effective - 0.03) / Double(count))
            var events: [CHHapticEvent] = []
            for i in 0..<count {
                let frac = count <= 1 ? 0.5 : Double(i) / Double(count - 1)
                let bell = sin(.pi * (0.20 + 0.60 * frac))
                events.append(transient(at: Double(i) * stride,
                                        intensity: Float(0.36 + 0.24 * bell),
                                        sharpness: Float(0.68 + 0.14 * bell)))
            }
            events.append(transient(at: Double(count) * stride, intensity: 0.78, sharpness: 0.50))
            return (events, [])
        }
        // 5. Longer road (1400m..5000m): subtle departure -> smooth continuous road glide -> arrival click
        let longRatio = max(0, min(1, (distance - 1_400) / 3_600))
        let effective = durationMs > 0 ? max(0.26, min(1.50, Double(durationMs) / 1000.0 - 0.036)) : (0.42 + longRatio * 0.48)
        let glideDur = max(0.14, min(1.30, effective - 0.064))
        let startTick = transient(at: 0, intensity: 0.44, sharpness: 0.76)
        let glide = CHHapticEvent(
            eventType: .hapticContinuous,
            parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: Float(0.48 + 0.16 * longRatio)),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.52),
            ],
            relativeTime: 0.028,
            duration: glideDur)
        let curve = CHHapticParameterCurve(
            parameterID: .hapticIntensityControl,
            controlPoints: [
                .init(relativeTime: 0, value: 0.12),
                .init(relativeTime: glideDur * 0.30, value: 0.65),
                .init(relativeTime: glideDur * 0.72, value: 0.88),
                .init(relativeTime: glideDur, value: 0.08),
            ],
            relativeTime: 0.028)
        let land = transient(at: 0.028 + glideDur + 0.016, intensity: 0.80, sharpness: 0.50)
        return ([startTick, glide, land], [curve])
    }
}

@MainActor
private final class MobileWebDiagnostics: NSObject, WKScriptMessageHandler {
    weak var controller: MobileAlbumController?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let data = message.body as? [String: Any],
              let kind = data["kind"] as? String else { return }
        controller?.webDiagnostic(kind, detail: data["detail"] as? String ?? "")
    }
}

/// WebKit storage is scoped to the HTTP port. Keep the album's preferences in
/// its application container as well, so a new listener cannot reset them.
@MainActor
private final class MobileWebPreferences: NSObject, WKScriptMessageHandler {
    private struct Snapshot: Codable, Equatable {
        var values: [String: String] = [:]
        var removed: Set<String> = []
    }

    private let file: URL
    private var snapshot: Snapshot
    private var dirty = false
    private var documentID = ""
    private var documentSequence = 0
    private var activeSequence = 0
    private var pendingDocuments: [String: Int] = [:]
    var isTrusted: ((URL) -> Bool)?

    override init() {
        let file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ShiguangWebPreferences.json")
        self.file = file
        snapshot = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Snapshot.self, from: $0) } ?? Snapshot()
        super.init()
    }

    func documentMetadata() -> String {
        let candidate = UUID().uuidString
        documentSequence += 1
        pendingDocuments[candidate] = documentSequence
        let payload: [String: Any] = ["document": candidate, "values": snapshot.values, "removed": Array(snapshot.removed)]
        return (try? JSONSerialization.data(withJSONObject: payload))?.base64EncodedString() ?? ""
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url, isTrusted?(url) == true,
              let data = message.body as? [String: Any], let candidate = data["document"] as? String,
              let kind = data["kind"] as? String else { return }
        if kind == "adopt", let sequence = pendingDocuments[candidate], sequence > activeSequence {
            // A request for HTML is not necessarily a committed navigation. Only
            // a page that actually initializes its storage takes over the bridge.
            documentID = candidate
            activeSequence = sequence
            pendingDocuments = pendingDocuments.filter { $0.value > sequence }
        }
        guard candidate == documentID else { return }
        var updated = snapshot
        if kind == "adopt", let values = data["values"] as? [String: String] {
            for (key, value) in values where key.hasPrefix("shiguang-") && updated.values[key] == nil && !updated.removed.contains(key) {
                updated.values[key] = value
            }
        } else if let key = data["key"] as? String, key.hasPrefix("shiguang-") {
            if kind == "set", let value = data["value"] as? String {
                updated.values[key] = value
                updated.removed.remove(key)
            } else if kind == "remove" {
                updated.values.removeValue(forKey: key)
                updated.removed.insert(key)
            }
        }
        dirty = dirty || updated != snapshot
        guard dirty else { return }
        snapshot = updated
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(snapshot).write(to: file, options: .atomic)
            dirty = false
        } catch {
            NSLog("[ShiguangWeb] unable to save local preferences")
        }
    }
}

private struct MobileWebResponse {
    let status: Int
    let mime: String
    let data: Data

    static func json<T: Encodable>(_ value: T) -> MobileWebResponse {
        guard let data = try? JSONEncoder().encode(value) else { return failure(500) }
        return MobileWebResponse(status: 200, mime: "application/json; charset=utf-8", data: data)
    }

    static func rawJSON(_ value: String) -> MobileWebResponse {
        MobileWebResponse(status: 200, mime: "application/json; charset=utf-8", data: Data(value.utf8))
    }

    static func object(_ value: Any) -> MobileWebResponse {
        guard let data = try? JSONSerialization.data(withJSONObject: value) else { return .failure(500) }
        return MobileWebResponse(status: 200, mime: "application/json; charset=utf-8", data: data)
    }

    static func failure(_ status: Int) -> MobileWebResponse {
        MobileWebResponse(status: status, mime: "text/plain; charset=utf-8", data: Data())
    }
}

@MainActor
private final class MobileWebContent {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("MobileWeb", isDirectory: true)
        .resolvingSymlinksInPath().standardizedFileURL
    let catalog = MobilePhotoCatalog()
    let mapPreferences = MobileMapPreferences()
    let haptics = MobileHaptics()
    let webPreferences = MobileWebPreferences()
    lazy var posterMap = MobilePosterMap(preferences: mapPreferences)
    let artwork = MobileArtwork()
    let photoContext = MobilePhotoContext()
    lazy var weather = MobileWeather(catalog: catalog)
    lazy var widget = MobileWidgetSupport(catalog: catalog)
    let roads = MobileOfflineRoads()
    lazy var routeBackfill = MobileRouteBackfill(roads: roads, catalog: catalog)
    var mapCommand: (([String: Any]) -> Void)?
    var mapProviderChanged: (() -> Void)?
    private(set) var sessionPath = "/phone/\(UUID().uuidString.lowercased())/"
    var origin: URL?

    func renewSession() async -> String {
        posterMap.reset()
        sessionPath = "/phone/\(UUID().uuidString.lowercased())/"
        await catalog.invalidate()
        weather.libraryChanged()
        return sessionPath
    }

    func route(for url: URL) -> String? {
        guard isLocal(url),
              url.path.hasPrefix(sessionPath) else { return nil }
        return String(url.path.dropFirst(sessionPath.count))
    }

    func isLocal(_ url: URL) -> Bool {
        guard let origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }

    func response(for url: URL) async -> MobileWebResponse {
        let session = sessionPath
        if let route = route(for: url) {
            let result = await api(route, url: url)
            return session == sessionPath ? result : .failure(403)
        }
        if url.path.hasPrefix("/phone/") { return .failure(403) }
        return asset(url)
    }

    private func asset(_ url: URL) -> MobileWebResponse {
        guard isLocal(url) else { return .failure(403) }
        if url.path == "/" || url.path.isEmpty {
            guard let html = try? String(contentsOf: root.appendingPathComponent("index.html"), encoding: .utf8) else { return .failure(404) }
            let theme = UITraitCollection.current.userInterfaceStyle == .dark ? "dark" : "light"
            let document = html.replacingOccurrences(of: "__DEVICE_PATH__", with: sessionPath)
                .replacingOccurrences(of: "__COLOR_SCHEME__", with: theme)
                .replacingOccurrences(of: "__DEVICE_PLATFORM__", with: "ios")
                .replacingOccurrences(of: "__DEVICE_PREFERENCES__", with: webPreferences.documentMetadata())
                .replacingOccurrences(of: " crossorigin", with: "")
            return MobileWebResponse(status: 200, mime: "text/html; charset=utf-8", data: Data(document.utf8))
        }
        let relative = String(url.path.dropFirst())
        guard relative.hasPrefix("assets/") || relative.hasPrefix("demo-photos/") ||
                ["world-countries.geojson", "poster-water.geojson", "trail-baby.gif"].contains(relative),
              !relative.split(separator: "/").contains("..") else { return .failure(404) }
        let file = root.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
        let rootComponents = root.pathComponents
        guard file.pathComponents.count > rootComponents.count,
              file.pathComponents.starts(with: rootComponents) else {
            NSLog("[ShiguangLocal] rejected bundled resource path %@", relative)
            return .failure(403)
        }
        guard let data = try? Data(contentsOf: file) else {
            NSLog("[ShiguangLocal] missing bundled resource %@", relative)
            return .failure(404)
        }
        let mime: String
        switch file.pathExtension.lowercased() {
        case "js": mime = "text/javascript; charset=utf-8"
        case "css": mime = "text/css; charset=utf-8"
        case "json", "geojson": mime = "application/json"
        case "webp": mime = "image/webp"
        case "png": mime = "image/png"
        case "jpg", "jpeg": mime = "image/jpeg"
        case "gif": mime = "image/gif"
        case "otf": mime = "font/otf"
        case "woff": mime = "font/woff"
        case "woff2": mime = "font/woff2"
        case "txt": mime = "text/plain; charset=utf-8"
        default: return .failure(404)
        }
        return MobileWebResponse(status: 200, mime: mime, data: data)
    }

    private func api(_ route: String, url: URL) async -> MobileWebResponse {
        let parts = route.split(separator: "/").map(String.init)
        do {
            switch parts.first {
            case "access":
                var state = await catalog.access()
                if state.allowed {
                    weather.activate()
                    photoContext.activateAddressBackfill(catalog: catalog)
                }
                state.mapConfigured = true
                state.mapEnabled = mapPreferences.selected != .offline
                state.mapProvider = mapPreferences.selected.rawValue
                state.mapProviders = mapPreferences.providers.map(\.rawValue)
                state.amapConfigured = mapPreferences.amapConfigured
                state.googleConfigured = mapPreferences.googleConfigured
                state.addressConsent = photoContext.addressConsent
                state.birthdayEnabled = photoContext.birthdayEnabled
                state.weatherEnabled = weather.enabled
                return .json(state)
            case "albums": return .json(try await catalog.albumList())
            case "index" where parts.count == 2:
                return .json(try await catalog.index(for: parts[1]))
            case "locations" where parts.count == 4:
                guard let offset = Int(parts[2]), let count = Int(parts[3]) else { return .failure(400) }
                return .json(try await catalog.positions(album: parts[1], offset: offset, count: count))
            case "photo-location-references" where parts.count == 2:
                return .json(try await catalog.references(for: parts[1]))
            case "thumb", "preview":
                guard (2...3).contains(parts.count) else { return .failure(400) }
                let thumbnail = parts[0] == "thumb"
                let edge = parts.count == 3 ? Int(parts[2]) ?? 1400 : thumbnail ? 256 : 1600
                let data = try await catalog.image(id: parts[1], edge: edge, thumbnail: thumbnail)
                return MobileWebResponse(status: 200, mime: "image/jpeg", data: data)
            case "trail-avatar-status": return .json(artwork.revision(.avatar) > 0)
            case "privacy-cover-status": return .json(artwork.revision(.cover))
            case "trail-avatar", "privacy-cover":
                let kind: MobileArtwork.Kind = parts[0] == "trail-avatar" ? .avatar : .cover
                if kind == .cover {
                    let revision = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
                        .first(where: { $0.name == "v" })?.value.flatMap(Int.init)
                    guard revision == artwork.revision(kind) else { return .failure(404) }
                }
                guard let (data, mime) = artwork.bytes(kind) else { return .failure(404) }
                return MobileWebResponse(status: 200, mime: mime, data: data)
            case "widget-open":
                guard await catalog.access().allowed else { return .rawJSON("null") }
                return widget.consumeOpenRequest().map { .object($0) } ?? .rawJSON("null")
            case "widget-refresh":
                widget.refresh()
                return .rawJSON("{}")
            case "widget-places" where parts.count == 2:
                guard let data = decodedBytes(parts[1], maximum: 30_000) else { return .failure(400) }
                try await widget.updatePlaces(data)
                return .rawJSON("{}")
            case "map-log": return .object(mapPreferences.diagnostics)
            case "map-preference" where parts.count == 2:
                if parts[1] == "retry" { mapPreferences.retry() }
                else {
                    guard let provider = MobileMapProvider(rawValue: parts[1]), mapPreferences.select(provider) else { return .failure(400) }
                }
                mapProviderChanged?()
                return .rawJSON("{}")
            case "map-command" where parts.count == 2:
                var encoded = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
                guard encoded.count <= 48_000 else { return .failure(400) }
                while encoded.count % 4 != 0 { encoded += "=" }
                guard let data = Data(base64Encoded: encoded),
                      let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return .failure(400) }
                mapCommand?(command)
                return .rawJSON("{}")
            case "photo-address" where parts.count == 2:
                let coordinate = try await catalog.photoLocation(id: parts[1]).coordinate
                let address = photoContext.cachedAddress(coordinate)
                let label: Any = address.map { $0.label as Any } ?? NSNull()
                let area: Any = photoContext.cachedArea(coordinate).map { $0 as Any } ?? NSNull()
                return .object(["address": label, "area": area, "enabled": true])
            case "birthday-year" where parts.count == 2:
                guard await catalog.access().allowed, let year = Int(parts[1]) else { return .failure(403) }
                return .json(try photoContext.birthdays(year: year))
            case "weather-request" where parts.count == 2:
                guard let request = decodedPayload(parts[1], maximum: 16_000) else { return .failure(400) }
                return .json(try await weather.request(request))
            case "cache-status":
                let counts = await catalog.cachedCounts()
                let addressStatus = photoContext.addressBackfillStatus()
                let weatherStatus = weather.progress()
                let resumable = ["paused", "interrupted", "error", "missing"]
                let canResume = weather.paused || routeBackfill.canResume ||
                    resumable.contains(addressStatus["state"] as? String ?? "") ||
                    resumable.contains(weatherStatus["state"] as? String ?? "")
                return .object(["locations": counts.total, "located": counts.located, "addresses": photoContext.addressCount,
                                "bytes": counts.bytes,
                                "backfill": ["scan": weather.scanProgress(), "weather": weatherStatus,
                                             "address": addressStatus, "route": routeBackfill.status(),
                                             "canResume": canResume]])
            case "location-scan" where parts.count == 2:
                guard parts[1] == "enable" || parts[1] == "disable" else { return .failure(400) }
                await catalog.setAutomaticScan(parts[1] == "enable")
                return .rawJSON("{}")
            case "weather-status": return .json(weather.status())
            case "weather-log": return .object(weather.diagnostics())
            case "road-status": return .object(roads.status())
            case "road-download" where parts.count == 2:
                try roads.download(parts[1])
                return .rawJSON("{}")
            case "road-cancel" where parts.count == 2:
                try roads.cancelDownload(parts[1])
                return .rawJSON("{}")
            case "road-delete" where parts.count == 2:
                let deleted = try roads.delete(parts[1])
                if deleted { routeBackfill.invalidate() }
                return .json(["deleted": deleted])
            case "road-clear-cache":
                routeBackfill.invalidate()
                roads.clearCache()
                return .rawJSON("{}")
            case "road-route" where parts.count == 2:
                guard let request = decodedPayload(parts[1], maximum: 4096) else { return .failure(400) }
                return .json(try roads.submit(request))
            case "road-route-status" where parts.count == 2:
                guard let id = Int(parts[1]), id > 0 else { return .failure(400) }
                return .json(roads.result(id))
            case "road-route-cancel" where parts.count == 2:
                guard let id = Int(parts[1]), id > 0 else { return .failure(400) }
                roads.cancel(id)
                return .rawJSON("{}")
            case "road-cached" where parts.count == 2:
                guard let request = decodedPayload(parts[1], maximum: 12_000) else { return .failure(400) }
                return .json(try roads.cached(request))
            case "poster-map" where parts.count == 2:
                guard let request = decodedPayload(parts[1], maximum: 64_000) else { return .failure(400) }
                return .object(try posterMap.start(request, sessionPath: sessionPath))
            case "poster-map-status" where parts.count == 3:
                guard let generation = Int(parts[1]), let id = Int(parts[2]) else { return .failure(400) }
                return .object(try posterMap.status(generation: generation, id: id, sessionPath: sessionPath))
            case "poster-map-image" where parts.count == 3:
                guard let generation = Int(parts[1]), let id = Int(parts[2]) else { return .failure(400) }
                let image = try posterMap.image(generation: generation, id: id, sessionPath: sessionPath)
                return MobileWebResponse(status: 200, mime: "image/jpeg", data: image)
            case "poster-map-cancel" where (2...3).contains(parts.count):
                guard let generation = Int(parts[1]) else { return .failure(400) }
                posterMap.cancel(generation: generation, id: parts.count == 3 ? Int(parts[2]) : nil, sessionPath: sessionPath)
                return .rawJSON("{}")
            case "haptic" where parts.count == 2:
                if parts[1] == "trail-cancel" { haptics.cancelTrail() }
                else { haptics.playCardCue(parts[1]) }
                return .rawJSON("{}")
            case "haptic-trail" where parts.count == 4:
                if let dist = Double(parts[1]), let dur = Int(parts[2]) {
                    haptics.playTrailMove(distanceMeters: dist, durationMs: dur, kind: parts[3])
                }
                return .rawJSON("{}")
            case "haptic-preference" where parts.count == 3:
                let enabled = parts[2] == "on"
                if parts[1] == "cards" { haptics.setCardsEnabled(enabled); return .rawJSON("{}") }
                if parts[1] == "trail" { haptics.setTrailEnabled(enabled); return .rawJSON("{}") }
                return .failure(400)
            default: return .failure(501)
            }
        } catch MobileCatalogError.denied { return .failure(403) }
        catch MobileCatalogError.missing { return .failure(404) }
        catch MobileCatalogError.invalid { return .failure(400) }
        catch MobilePosterMap.Failure.invalid { return .failure(400) }
        catch MobilePosterMap.Failure.stale { return .failure(404) }
        catch MobilePosterMap.Failure.unavailable { return .failure(503) }
        catch { return .failure(500) }
    }

    private func decodedBytes(_ input: String, maximum: Int) -> Data? {
        guard !input.isEmpty, input.count <= maximum else { return nil }
        var encoded = input.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while encoded.count % 4 != 0 { encoded += "=" }
        return Data(base64Encoded: encoded)
    }

    private func decodedPayload(_ input: String, maximum: Int) -> [String: Any]? {
        guard let data = decodedBytes(input, maximum: maximum) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}

/// The HTTP origin is bound to loopback. Opening the UI requires a random
/// launch token, and private photo routes require the independent session path.
/// Bundled application assets can load even when WebKit disables cookies.
private final class MobileLoopbackServer {
    private let queue = DispatchQueue(label: "cn.shiguang.mobile-http")
    private let listener: NWListener
    private let content: MobileWebContent
    private let token = UUID().uuidString + UUID().uuidString
    private let cookieName = "shiguang_local"
    private let headerEnd = Data([13, 10, 13, 10])

    init(content: MobileWebContent, port: NWEndpoint.Port = 49321) throws {
        self.content = content
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
        listener = try NWListener(using: parameters)
    }

    func start(ready: @escaping (URL) -> Void, failed: @escaping (Error) -> Void) {
        listener.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                guard let port = self.listener.port,
                      let url = URL(string: "http://127.0.0.1:\(port.rawValue)/?launch=\(self.token)") else { return }
                ready(url)
            case .failed(let error): failed(error)
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: self.queue)
            self.receive(connection, buffer: Data())
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }

    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, complete, error in
            guard let self else { connection.cancel(); return }
            var incoming = buffer
            if let data { incoming.append(data) }
            if incoming.count > 128 * 1024 {
                self.send(.failure(413), connection: connection)
            } else if let end = incoming.range(of: self.headerEnd) {
                self.handle(Data(incoming[..<end.lowerBound]), connection: connection)
            } else if complete || error != nil {
                connection.cancel()
            } else {
                self.receive(connection, buffer: incoming)
            }
        }
    }

    private func handle(_ data: Data, connection: NWConnection) {
        guard let text = String(data: data, encoding: .utf8), let port = listener.port else {
            send(.failure(400), connection: connection); return
        }
        let lines = text.components(separatedBy: "\r\n")
        let request = lines.first?.split(separator: " ") ?? []
        guard request.count == 3, request[1].hasPrefix("/"), !request[1].hasPrefix("//") else {
            send(.failure(400), connection: connection); return
        }
        guard request[0] == "GET" || request[0] == "HEAD" else {
            send(.failure(405), connection: connection); return
        }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[String(line[..<colon]).lowercased()] = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
        }
        let host = "127.0.0.1:\(port.rawValue)"
        guard headers["host"] == host,
              let url = URL(string: "http://\(host)\(request[1])") else {
            send(.failure(403), connection: connection); return
        }
        let launch = url.path == "/" && URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
            .first(where: { $0.name == "launch" })?.value == token
        let authenticated = headers["cookie"]?.components(separatedBy: ";")
            .contains(where: { $0.trimmingCharacters(in: .whitespaces) == "\(cookieName)=\(token)" }) ?? false
        let publicAsset = url.path.hasPrefix("/assets/") || url.path.hasPrefix("/demo-photos/") ||
            ["/world-countries.geojson", "/poster-water.geojson", "/trail-baby.gif"].contains(url.path)
        let privateRoute = url.path.hasPrefix("/phone/")
        let crossSite = headers["sec-fetch-site"] == "cross-site"
        // The content handler validates the entire random session prefix before
        // returning any PhotoKit data. The launch token is never in static assets.
        guard launch || authenticated || (!crossSite && (publicAsset || privateRoute)) else {
            if publicAsset { NSLog("[ShiguangLocal] bundled asset denied") }
            send(.failure(403), connection: connection); return
        }
        Task { [weak self] in
            guard let self else { connection.cancel(); return }
            let response = await self.content.response(for: url)
            if publicAsset && ["js", "css"].contains(url.pathExtension) {
                NSLog("[ShiguangLocal] %@ resource status %d (cookie: %@)", url.pathExtension, response.status,
                      authenticated ? "present" : "absent")
            }
            self.send(response, connection: connection, headOnly: request[0] == "HEAD", setCookie: launch)
        }
    }

    private func send(_ response: MobileWebResponse, connection: NWConnection,
                      headOnly: Bool = false, setCookie: Bool = false) {
        let reasons: [Int: String] = [200: "OK", 400: "Bad Request", 403: "Forbidden", 404: "Not Found",
                                      405: "Method Not Allowed", 413: "Payload Too Large", 500: "Internal Server Error",
                                      501: "Not Implemented", 503: "Service Unavailable"]
        var headers = "HTTP/1.1 \(response.status) \(reasons[response.status] ?? "Error")\r\n"
        headers += "Content-Type: \(response.mime)\r\nContent-Length: \(response.data.count)\r\n"
        headers += "Cache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\n"
        if setCookie { headers += "Set-Cookie: \(cookieName)=\(token); Path=/; HttpOnly; SameSite=Strict\r\n" }
        if response.mime.hasPrefix("text/html") {
            headers += "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'\r\n"
        }
        headers += "\r\n"
        var payload = Data(headers.utf8)
        if !headOnly { payload.append(response.data) }
        connection.send(content: payload, completion: .contentProcessed { _ in connection.cancel() })
    }
}

@MainActor
final class MobileAlbumController: UIViewController, WKNavigationDelegate, PHPhotoLibraryChangeObserver, @preconcurrency CLLocationManagerDelegate, UIDocumentPickerDelegate {
    private let content = MobileWebContent()
    private var localServer: MobileLoopbackServer?
    private var launchURL: URL?
    private var web: WKWebView!
    private var nativeMap: MobileNativeMap?
    private let diagnostics = MobileWebDiagnostics()
    private let exporter = MobileExport()
    private let playbackRecorder = MobilePlaybackRecorder()
    private let loadingView = UIStackView()
    private let loadingLabel = UILabel()
    private let retryButton = UIButton(type: .system)
    private let location = CLLocationManager()
    private var locationRequested = false
    private var previousAuthorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    private var reloadTask: Task<Void, Never>?
    private var resettingCache = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        content.posterMap.host = view
        content.photoContext.amapKeyProvider = { [weak prefs = content.mapPreferences] in
            guard let prefs, prefs.amapConfigured else { return nil }
            return prefs.key
        }
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-shiguang-ui-enable-weather") {
            content.weather.setEnabled(true)
        }
        #endif
        #if DEBUG && SHIGUANG_AMAP
        if ProcessInfo.processInfo.arguments.contains("-shiguang-test-amap-address") {
            Task { await content.photoContext.debugPublicAMapAddress() }
        }
        #endif
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        exporter.presenter = self
        content.artwork.presenter = self
        content.artwork.event = { [weak self] name, detail in self?.event(name, detail: detail) }
        exporter.isTrusted = { [weak self] url in self?.content.isLocal(url) == true }
        exporter.result = { [weak self] result in self?.event("album-export-result", detail: result) }
        configuration.userContentController.addScriptMessageHandler(exporter, contentWorld: .page, name: "albumExport")
        configuration.userContentController.addUserScript(WKUserScript(source: MobileExport.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        playbackRecorder.validate = { [weak self] url, path in
            guard let self else { return false }
            return self.content.isLocal(url) && path == self.content.sessionPath
        }
        playbackRecorder.event = { [weak self] name, detail in self?.event(name, detail: detail) }
        playbackRecorder.export = { [weak self] url, id, action in self?.exporter.exportReplay(url, id: id, action: action) }
        #if DEBUG
        let recordingAvailableForSession = !ProcessInfo.processInfo.arguments.contains("-shiguang-ui-no-recording")
        #else
        let recordingAvailableForSession = true
        #endif
        if recordingAvailableForSession {
            configuration.userContentController.add(playbackRecorder, name: "albumReplay")
            configuration.userContentController.addUserScript(WKUserScript(source: MobilePlaybackRecorder.script,
                                                                             injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        diagnostics.controller = self
        configuration.userContentController.add(diagnostics, name: "albumDiagnostics")
        content.webPreferences.isTrusted = { [weak self] url in
            return self?.content.isLocal(url) == true && url.path == "/"
        }
        configuration.userContentController.add(content.webPreferences, name: "albumPreferences")
        configuration.userContentController.addUserScript(WKUserScript(source: """
        (() => {
          const report = (kind, detail) => {
            try { window.webkit.messageHandlers.albumDiagnostics.postMessage({kind, detail: String(detail || '').slice(0, 200)}); } catch (_) {}
          };
          window.addEventListener('error', event => report('error', event.message || (event.target?.tagName || 'resource')),
            true);
          window.addEventListener('unhandledrejection', event => report('rejection', event.reason));
          document.addEventListener('gesturestart', event => event.preventDefault(), { passive: false });
          document.addEventListener('DOMContentLoaded', () => {
            report('document', document.readyState);
            const root = document.getElementById('root');
            if (!root) { report('error', 'Missing app root'); return; }
            const observer = new MutationObserver(check);
            function check() {
              if (root.childElementCount > 0) { observer.disconnect(); report('ready', 'React mounted'); }
            }
            observer.observe(root, {childList: true}); check();
            setTimeout(() => { if (!root.childElementCount) report('timeout', 'React root empty'); }, 8000);
          });
        })();
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        web.scrollView.bounces = false
        web.scrollView.minimumZoomScale = 1
        web.scrollView.maximumZoomScale = 1
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ])
        nativeMap = MobileNativeMap(parent: view, web: web, preferences: content.mapPreferences,
                                    catalog: content.catalog, artwork: content.artwork, haptics: content.haptics) { [weak self] name, detail in self?.event(name, detail: detail) }
        content.mapCommand = { [weak self] value in self?.nativeMap?.command(value) }
        content.mapProviderChanged = { [weak self] in
            self?.nativeMap?.providerChanged()
            self?.content.posterMap.reset()
        }
        loadingView.axis = .vertical
        loadingView.alignment = .center
        loadingView.spacing = 16
        loadingView.translatesAutoresizingMaskIntoConstraints = false
        loadingLabel.text = "拾光 · 正在打开相册"
        loadingLabel.font = .preferredFont(forTextStyle: .headline)
        loadingLabel.textColor = .label
        loadingLabel.numberOfLines = 0
        loadingLabel.textAlignment = .center
        retryButton.setTitle("重新加载", for: .normal)
        retryButton.addTarget(self, action: #selector(retryWeb), for: .touchUpInside)
        retryButton.isHidden = true
        loadingView.addArrangedSubview(loadingLabel)
        loadingView.addArrangedSubview(retryButton)
        view.addSubview(loadingView)
        NSLayoutConstraint.activate([
            loadingView.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            loadingView.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            loadingView.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, constant: -36),
        ])
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyHundredMeters
        PHPhotoLibrary.shared().register(self)
        NotificationCenter.default.addObserver(self, selector: #selector(applicationActive),
                                                name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(widgetLinkArrived),
                                               name: MobileWidgetLink.notification, object: nil)
        widgetLinkArrived()
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        let testPort = arguments.firstIndex(of: "-shiguang-ui-web-port").flatMap { index in
            arguments.indices.contains(index + 1) ? UInt16(arguments[index + 1]) : nil
        }.flatMap { NWEndpoint.Port(rawValue: $0) }
        startLocalServer(port: testPort ?? 49321)
        #else
        startLocalServer()
        #endif
    }

    deinit {
        localServer?.stop()
        PHPhotoLibrary.shared().unregisterChangeObserver(self)
        NotificationCenter.default.removeObserver(self)
    }

    @objc private func applicationActive() {
        let authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if authorization != previousAuthorization { refreshLibrary() }
        if authorization == .authorized || authorization == .limited {
            content.weather.activate()
            content.photoContext.activateAddressBackfill(catalog: content.catalog)
        }
        content.widget.refresh()
        publishContext(refreshBirthdays: true)
    }

    @objc private func widgetLinkArrived() {
        if let url = MobileWidgetLink.consume(), content.widget.receive(url: url) {
            event("album-widget-available", detail: true)
        }
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard web != nil, previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle else { return }
        nativeMap?.updateAppearance()
        event("album-system-theme", detail: traitCollection.userInterfaceStyle == .dark ? "dark" : "light")
    }

    @objc private func retryWeb() {
        playbackRecorder.reset()
        exporter.reset()
        content.posterMap.reset()
        loadingView.isHidden = false
        loadingLabel.text = "拾光 · 正在打开相册"
        retryButton.isHidden = true
        if let launchURL { web.load(URLRequest(url: launchURL)) }
        else { startLocalServer() }
    }

    private func startLocalServer(port: NWEndpoint.Port = 49321) {
        localServer?.stop()
        do {
            let server = try MobileLoopbackServer(content: content, port: port)
            localServer = server
            server.start(ready: { [weak self] url in
                Task { @MainActor in
                    guard let self else { return }
                    self.launchURL = url
                    self.content.origin = url
                    NSLog("[ShiguangWeb] local listener ready on port %d", url.port ?? 0)
                    self.web.load(URLRequest(url: url))
                }
            }, failed: { [weak self] error in
                Task { @MainActor in
                    guard let self else { return }
                    if port != .any { self.startLocalServer(port: .any) }
                    else { self.showWebFailure(error) }
                }
            })
        } catch {
            if port != .any { startLocalServer(port: .any) }
            else { showWebFailure(error) }
        }
    }

    fileprivate func webDiagnostic(_ kind: String, detail: String) {
        NSLog("[ShiguangWeb] %@ %@", kind, detail)
        if kind == "ready" {
            loadingView.isHidden = true
        } else if kind == "timeout" {
            loadingLabel.text = "相册界面加载时间较长"
            retryButton.isHidden = false
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showWebFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showWebFailure(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        showWebFailure(URLError(.networkConnectionLost))
    }

    private func showWebFailure(_ error: Error) {
        NSLog("[ShiguangWeb] navigation error: %@", error.localizedDescription)
        loadingView.isHidden = false
        loadingLabel.text = "相册界面加载失败"
        retryButton.isHidden = false
    }

    nonisolated func photoLibraryDidChange(_ changeInstance: PHChange) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            let authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
            if authorization == .authorized && authorization == self.previousAuthorization {
                self.refreshContent()
            } else { self.refreshLibrary() }
        }
    }

    private func refreshContent() {
        reloadTask?.cancel()
        reloadTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(200))
            guard let self, !Task.isCancelled else { return }
            await self.content.catalog.invalidate()
            self.content.weather.libraryChanged()
            self.content.widget.refresh(force: true)
            self.event("album-library-changed", detail: true)
        }
    }

    private func refreshLibrary() {
        previousAuthorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        playbackRecorder.reset()
        exporter.reset()
        content.routeBackfill.pause()
        reloadTask?.cancel()
        reloadTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(200))
            guard let self, !Task.isCancelled else { return }
            let path = await self.content.renewSession()
            self.content.widget.refresh(force: true)
            self.nativeMap?.providerChanged()
            self.event("album-access", detail: path)
        }
    }

    private func event(_ name: String, detail: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: detail, options: [.fragmentsAllowed]),
              let encoded = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(name)',{detail:\(encoded)}))")
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if content.isLocal(url), url.path.isEmpty || url.path == "/" {
            decisionHandler(.allow); return
        }
        if let route = content.route(for: url) {
            decisionHandler(.cancel)
            if navigationAction.navigationType == .linkActivated { action(route) }
            return
        }
        decisionHandler(.cancel)
    }

    private func action(_ route: String) {
        switch route {
        case "request":
            if PHPhotoLibrary.authorizationStatus(for: .readWrite) == .limited {
                PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: self) { [weak self] _ in
                    Task { @MainActor in self?.refreshLibrary() }
                }
            } else {
                Task { [weak self] in
                    _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
                    self?.refreshLibrary()
                }
            }
        case "refresh": refreshContent()
        case "rebuild-location-cache": resetLocationCache(rebuild: true)
        case "clear-location-cache": resetLocationCache(rebuild: false)
        case "settings":
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        case "map-settings": configureAMap()
        case "google-map-settings": configureGoogleMap()
        case "widget-pin":
            content.widget.refresh(force: true)
            let message = content.widget.available
                ? "长按 iPhone 主屏幕空白处，选择「编辑」或添加小组件，搜索「拾光足迹地图」。长按小组件可修改相册、时间、区域、热力和路线视图。"
                : "当前系统或安装版本尚未提供桌面小组件。"
            let alert = UIAlertController(title: "添加桌面小组件", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "完成", style: .default))
            present(alert, animated: true)
        case "road-import":
            let type = UTType(filenameExtension: "rd5") ?? .data
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [type, .data], asCopy: false)
            picker.allowsMultipleSelection = true
            picker.delegate = self
            present(picker, animated: true)
        case "pick-trail-avatar": content.artwork.choose(.avatar)
        case "pick-trail-gif": content.artwork.chooseGIF()
        case "remove-trail-avatar": content.artwork.remove(.avatar)
        case "pick-privacy-cover": content.artwork.choose(.cover)
        case "remove-privacy-cover": content.artwork.remove(.cover)
        case "birthday-toggle":
            Task { [weak self] in
                guard let self else { return }
                if self.content.photoContext.birthdayEnabled { self.content.photoContext.birthdayEnabled = false }
                else if await self.content.photoContext.requestCalendar() { self.content.photoContext.birthdayEnabled = true }
                else { self.publishContext(refreshBirthdays: true, error: "未获得日历读取权限"); return }
                self.publishContext(refreshBirthdays: true)
            }
        case "weather-toggle": toggleWeather()
        case "weather-source":
            if let url = URL(string: "https://open-meteo.com/en/license") { UIApplication.shared.open(url) }
        case "weather-clear":
            content.weather.clear()
            publishContext()
            event("album-weather-cleared", detail: true)
        case "queue-photo-backfill":
            Task { [weak self] in
                guard let self else { return }
                let weather = await self.content.weather.backfillAll()
                let addresses = await self.content.photoContext.startAddressBackfill(catalog: self.content.catalog)
                let routes = await self.content.routeBackfill.start()
                self.event("album-backfill-queued", detail: weather || addresses || routes)
            }
        case "queue-route-backfill":
            Task { [weak self] in
                guard let self else { return }
                self.event("album-backfill-queued", detail: await self.content.routeBackfill.start())
            }
        case "cancel-photo-backfill":
            content.weather.pause()
            content.photoContext.pauseAddressBackfill()
            content.routeBackfill.pause()
        case "address-settings": configureAddress()
        case "clear-photo-addresses":
            content.photoContext.clearAddresses()
            event("album-photo-address-cleared", detail: true)
        case "locate-device":
            locationRequested = true
            switch location.authorizationStatus {
            case .notDetermined: location.requestWhenInUseAuthorization()
            case .authorizedAlways, .authorizedWhenInUse: location.requestLocation()
            default:
                locationRequested = false
                event("album-device-position-error", detail: "请在系统设置允许拾光使用位置")
            }
        default:
            if route.hasPrefix("authorize-export/"), let authorization = exporter.authorize(String(route.dropFirst("authorize-export/".count))) {
                event("album-export-authorized", detail: authorization)
            } else if route.hasPrefix("resolve-photo-address/") {
                prepareAddressLookup(String(route.dropFirst("resolve-photo-address/".count)))
            } else if route.hasPrefix("trash-photo/") {
                let id = String(route.dropFirst("trash-photo/".count))
                Task { [weak self] in
                    guard let self else { return }
                    do {
                        try await self.content.catalog.delete(id: id)
                        self.event("album-photo-trash", detail: ["id": id, "status": "removed"])
                    } catch {
                        self.event("album-photo-trash", detail: ["id": id, "status": "cancelled", "message": "照片未删除"])
                    }
                }
            } else if route.hasPrefix("trash-photos/") {
                let raw = String(route.dropFirst("trash-photos/".count))
                let ids = raw.split(separator: ",").map(String.init).filter { !$0.isEmpty }
                Task { [weak self] in
                    guard let self else { return }
                    do {
                        let result = try await self.content.catalog.deleteBatch(ids: ids)
                        self.event("album-photo-trash-batch", detail: ["ids": result.removed, "bytes": result.bytes, "status": "removed"])
                    } catch {
                        self.event("album-photo-trash-batch", detail: ["ids": ids, "bytes": 0, "status": "cancelled", "message": "批量清理已取消"])
                    }
                }
            } else {
                let alert = UIAlertController(title: "iOS 版功能接入中", message: "当前版本可以使用相册与离线地图。", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "完成", style: .default))
                present(alert, animated: true)
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        content.roads.importFiles(urls)
    }

    private func resetLocationCache(rebuild: Bool) {
        guard !resettingCache else { return }
        resettingCache = true
        content.weather.pause()
        content.photoContext.pauseAddressBackfill()
        content.routeBackfill.invalidate()
        event("album-cache-status", detail: ["status": "working"])
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.content.catalog.resetLocationCache(rebuild: rebuild)
                self.playbackRecorder.reset()
                self.exporter.reset()
                let path = await self.content.renewSession()
                self.nativeMap?.providerChanged()
                self.event("album-cache-reset", detail: ["path": path, "rebuild": rebuild])
            } catch {
                self.event("album-cache-status", detail: ["status": "error", "message": "位置索引处理失败，请重试"])
            }
            self.resettingCache = false
        }
    }

    private func publishContext(refreshBirthdays: Bool = false, error: String? = nil) {
        var detail: [String: Any] = ["weatherEnabled": content.weather.enabled,
                                     "birthdayEnabled": content.photoContext.birthdayEnabled,
                                     "refreshBirthdays": refreshBirthdays]
        if let error { detail["error"] = error }
        event("album-context-preference", detail: detail)
    }

    private func toggleWeather() {
        if content.weather.enabled {
            content.weather.setEnabled(false)
            publishContext()
            return
        }
        let alert = UIAlertController(title: "启用历史天气",
                                      message: "使用照片的拍摄日期和约 0.1° 精度的区域坐标向 Open-Meteo 查询天气，查询结果保存在本机，可用于离线浏览和回放。开启后会在拾光运行时自动补全。",
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        alert.addAction(UIAlertAction(title: "同意并启用", style: .default) { [weak self] _ in
            guard let self else { return }
            self.content.weather.setEnabled(true)
            self.publishContext()
            Task { [weak self] in
                guard let self else { return }
                if await self.content.weather.backfillAll() {
                    self.event("album-backfill-queued", detail: true)
                }
            }
        })
        present(alert, animated: true)
    }

    private func configureAddress() {
        let enabled = content.photoContext.addressConsent
        let alert = UIAlertController(title: "地址查询授权", message: enabled
                                      ? "优先使用苹果系统地址服务。已授权高德地图后，可以单独启用高德地址备用服务。取消地址授权后将停止查询并保留已有缓存。"
                                      : "主动查看照片地址时，拾光会请你确认使用苹果系统地址服务。苹果没有结果时可以使用已授权的高德地址备用服务，查询过程可能联网。",
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "完成", style: .cancel))
        if enabled {
            if content.mapPreferences.amapConfigured {
                let fallback = content.photoContext.amapAddressConsent
                alert.addAction(UIAlertAction(title: fallback ? "关闭高德地址备用" : "启用高德地址备用", style: .default) { [weak self] _ in
                    self?.content.photoContext.amapAddressConsent = !fallback
                })
            }
            alert.addAction(UIAlertAction(title: "取消授权", style: .destructive) { [weak self] _ in
                self?.content.photoContext.addressConsent = false
                self?.event("album-address-preference", detail: ["enabled": false])
            })
        }
        present(alert, animated: true)
    }

    private func prepareAddressLookup(_ id: String) {
        let path = content.sessionPath
        Task { [weak self] in
            guard let self else { return }
            guard let point = try? await self.content.catalog.photoLocation(id: id).coordinate,
                  path == self.content.sessionPath else {
                self.event("album-photo-address", detail: ["id": id, "error": "无法读取照片位置"]); return
            }
            if self.content.photoContext.addressConsent || self.content.photoContext.cachedAddress(point) != nil {
                self.resolveAddress(id, point: point, path: path)
                return
            }
            let alert = UIAlertController(title: "查询照片地址？",
                                          message: "将经纬度交给苹果系统地址服务，查询可能联网。如果苹果没有结果且你已授权高德地图，将使用高德逆地理编码作为备用。地址标签在本机保留 7 天，可在设置中调整授权。",
                                          preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "取消", style: .cancel) { [weak self] _ in
                self?.event("album-photo-address", detail: ["id": id, "error": "已取消地址查询"])
            })
            alert.addAction(UIAlertAction(title: "同意并查询", style: .default) { [weak self] _ in
                guard let self else { return }
                self.content.photoContext.addressConsent = true
                self.content.photoContext.amapAddressConsent = self.content.mapPreferences.amapConfigured
                self.event("album-address-preference", detail: ["enabled": true])
                self.resolveAddress(id, point: point, path: path)
            })
            self.present(alert, animated: true)
        }
    }

    private func resolveAddress(_ id: String, point: CLLocationCoordinate2D, path: String) {
        Task { [weak self] in
            guard let self, path == self.content.sessionPath else { return }
            do {
                let address = try await self.content.photoContext.resolveAddress(point, canContinue: { [weak self] in
                    guard let self, path == self.content.sessionPath,
                          let current = try? await self.content.catalog.photoLocation(id: id).coordinate else { return false }
                    return current.latitude == point.latitude && current.longitude == point.longitude
                })
                guard path == self.content.sessionPath, (try? await self.content.catalog.photoLocation(id: id)) != nil else { return }
                self.event("album-photo-address", detail: ["id": id, "address": address.label])
            } catch {
                self.event("album-photo-address", detail: ["id": id, "error": "暂时无法取得地址，请稍后重试"])
            }
        }
    }

    private func configureAMap() {
        guard content.mapPreferences.providers.contains(.amap) else { return }
        let hasBundled = !content.mapPreferences.bundledKey.isEmpty
        let alert = UIAlertController(title: "高德地图授权", message: "高德 SDK 会联网获取当前视野的地图。\(hasBundled ? "可使用内置 Key 或录入自定义 iOS Key。" : "请录入与当前 Bundle ID 对应的 iOS Key。")", preferredStyle: .alert)
        alert.addTextField { field in
            field.isSecureTextEntry = true
            field.text = self.content.mapPreferences.customKey
            field.placeholder = "自定义 iOS Key"
        }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        if hasBundled {
            alert.addAction(UIAlertAction(title: "同意并使用内置 Key", style: .default) { [weak self] _ in
                guard let self else { return }
                self.content.photoContext.cancelAMapQueries()
                guard self.content.mapPreferences.useBundledAMapKey() else { return }
                self.content.mapPreferences.select(.amap)
                self.content.mapProviderChanged?()
                self.event("album-map-config", detail: true)
            })
        }
        if content.mapPreferences.amapConfigured {
            alert.addAction(UIAlertAction(title: "停用高德地图", style: .destructive) { [weak self] _ in
                self?.content.photoContext.amapAddressConsent = false
                self?.content.mapPreferences.disableAMap()
                self?.content.mapProviderChanged?()
                self?.event("album-map-config", detail: true)
            })
        }
        alert.addAction(UIAlertAction(title: "同意并使用自定义 Key", style: .default) { [weak self, weak alert] _ in
            guard let self, let value = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines),
                  value.range(of: "^[0-9a-fA-F]{32}$", options: .regularExpression) != nil else {
                let error = UIAlertController(title: "Key 格式不正确", message: "请输入 32 位高德 iOS Key。", preferredStyle: .alert)
                error.addAction(UIAlertAction(title: "完成", style: .default))
                self?.present(error, animated: true)
                return
            }
            self.content.photoContext.cancelAMapQueries()
            self.content.mapPreferences.saveAMapKey(value)
            self.content.mapPreferences.select(.amap)
            self.content.mapProviderChanged?()
            self.event("album-map-config", detail: true)
        })
        present(alert, animated: true)
    }

    private func configureGoogleMap() {
        guard content.mapPreferences.providers.contains(.google) else { return }
        let hasBundled = !content.mapPreferences.bundledGoogleKey.isEmpty
        let alert = UIAlertController(
            title: "谷歌地图授权",
            message: "谷歌 Maps JavaScript API 会在独立隔离视图中加载当前视野底图，中国大陆道路底图自动启用 WGS-84 ↔ GCJ-02 纠偏，不会上传照片或本地索引。\(hasBundled ? "可使用内置 Key 或录入自定义 Maps JavaScript API Key。" : "请录入在 Google Cloud 启用的 Maps JavaScript API Key。")",
            preferredStyle: .alert)
        alert.addTextField { field in
            field.isSecureTextEntry = true
            field.text = self.content.mapPreferences.customGoogleKey
            field.placeholder = "AIza... Maps JavaScript API Key"
        }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        if hasBundled {
            alert.addAction(UIAlertAction(title: "同意并使用内置 Key", style: .default) { [weak self] _ in
                guard let self, self.content.mapPreferences.useBundledGoogleKey() else { return }
                self.content.mapPreferences.select(.google)
                self.content.mapProviderChanged?()
                self.event("album-map-config", detail: true)
            })
        }
        if content.mapPreferences.googleConfigured {
            alert.addAction(UIAlertAction(title: "停用谷歌地图", style: .destructive) { [weak self] _ in
                self?.content.mapPreferences.disableGoogle()
                self?.content.mapProviderChanged?()
                self?.event("album-map-config", detail: true)
            })
        }
        alert.addAction(UIAlertAction(title: "同意并保存 Key", style: .default) { [weak self, weak alert] _ in
            guard let self, let value = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines),
                  MobileGoogleCoord.isValidApiKey(value) else {
                let error = UIAlertController(title: "Key 格式不正确", message: "请输入有效的 Google Maps JavaScript API Key。", preferredStyle: .alert)
                error.addAction(UIAlertAction(title: "完成", style: .default))
                self?.present(error, animated: true)
                return
            }
            self.content.mapPreferences.saveGoogleKey(value)
            self.content.mapPreferences.select(.google)
            self.content.mapProviderChanged?()
            self.event("album-map-config", detail: true)
        })
        present(alert, animated: true)
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard locationRequested else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: manager.requestLocation()
        case .denied, .restricted:
            locationRequested = false
            event("album-device-position-error", detail: "未获得设备定位权限")
        default: break
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard locationRequested, let current = locations.last else { return }
        locationRequested = false
        event("album-device-position", detail: ["lat": current.coordinate.latitude,
                                                 "lng": current.coordinate.longitude,
                                                 "accuracy": max(0, current.horizontalAccuracy)])
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard locationRequested else { return }
        locationRequested = false
        event("album-device-position-error", detail: "暂时无法取得当前位置")
    }
}

struct MobileAlbumScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> MobileAlbumController { MobileAlbumController() }
    func updateUIViewController(_ controller: MobileAlbumController, context: Context) { }
}
