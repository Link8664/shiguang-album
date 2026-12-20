import SwiftUI

@MainActor
enum MobileWidgetLink {
    static let notification = Notification.Name("ShiguangWidgetLink")
    private static var pending: URL?

    static func deliver(_ url: URL) {
        guard url.scheme == "shiguang-widget", url.host == "open" else { return }
        pending = url
        NotificationCenter.default.post(name: notification, object: nil)
    }

    static func consume() -> URL? {
        defer { pending = nil }
        return pending
    }
}

@main
struct SharedAlbumApp: App {
    var body: some Scene {
        WindowGroup { MobileAlbumScreen().onOpenURL { MobileWidgetLink.deliver($0) } }
    }
}
