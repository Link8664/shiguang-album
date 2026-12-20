import Foundation
import Photos
import UIKit
import WebKit

@MainActor
final class MobileExport: NSObject, WKScriptMessageHandlerWithReply {
    static let script = """
    (() => {
      const send = data => window.webkit.messageHandlers.albumExport.postMessage(data);
      window.AlbumExport = {
        begin: (token, mime, name, totalBytes) => send({method:'begin', token, mime, name, totalBytes}),
        write: (id, encoded) => send({method:'write', id, encoded}),
        finish: id => send({method:'finish', id}),
        cancel: id => send({method:'cancel', id})
      };
    })();
    """

    private struct Authorization {
        let token: String
        let action: String
        let expires: Date
    }

    private final class Transfer {
        let id: String
        let action: String
        let mime: String
        let expected: Int
        let file: URL
        let directory: URL
        let handle: FileHandle
        var written = 0

        init(id: String, action: String, mime: String, expected: Int, file: URL, directory: URL, handle: FileHandle) {
            self.id = id; self.action = action; self.mime = mime; self.expected = expected
            self.file = file; self.directory = directory; self.handle = handle
        }
    }

    weak var presenter: UIViewController?
    var isTrusted: ((URL) -> Bool)?
    var result: (([String: String]) -> Void)?
    private var authorization: Authorization?
    private var transfers: [String: Transfer] = [:]
    private let maximumBytes = 128 * 1024 * 1024

    func authorize(_ action: String) -> [String: Any]? {
        guard action == "save" || action == "share" else { return nil }
        let value = Authorization(token: UUID().uuidString, action: action, expires: Date().addingTimeInterval(90))
        authorization = value
        return ["token": value.token, "action": action, "expiresAt": value.expires.timeIntervalSince1970 * 1000]
    }

    func reset() {
        authorization = nil
        for transfer in transfers.values { clean(transfer) }
        transfers.removeAll()
    }

    func exportReplay(_ source: URL, id: String, action: String) {
        guard action == "save" || action == "share" else { return }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("shiguang-export-\(UUID().uuidString)", isDirectory: true)
        let file = directory.appendingPathComponent("拾光轨迹.mp4")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: source, to: file)
            let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            let transfer = Transfer(id: id, action: action, mime: "video/mp4", expected: size, file: file,
                                    directory: directory, handle: try FileHandle(forReadingFrom: file))
            if action == "save" { save(transfer) }
            else { share(transfer) }
        } catch {
            try? FileManager.default.removeItem(at: directory)
            result?(["id": id, "action": action, "status": "error", "message": "无法导出回放视频"])
        }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
              isTrusted?(url) == true, let data = message.body as? [String: Any],
              let method = data["method"] as? String else {
            replyHandler(response(error: "无效的导出会话"), nil); return
        }
        let value: String
        do {
            switch method {
            case "begin": value = try begin(data)
            case "write": value = try write(data)
            case "finish": value = try finish(data)
            case "cancel":
                if let id = data["id"] as? String, let transfer = transfers.removeValue(forKey: id) { clean(transfer) }
                value = response()
            default: value = response(error: "不支持的导出操作")
            }
        } catch { value = response(error: "无法处理导出文件") }
        replyHandler(value, nil)
    }

    private func response(id: String? = nil, error: String? = nil) -> String {
        var value: [String: Any] = ["ok": error == nil]
        if let id { value["id"] = id }
        if let error { value["error"] = error }
        return String(data: (try? JSONSerialization.data(withJSONObject: value)) ?? Data(), encoding: .utf8) ?? "{\"ok\":false}"
    }

    private func begin(_ data: [String: Any]) throws -> String {
        guard let authorization, authorization.expires > Date(), data["token"] as? String == authorization.token,
              let mime = data["mime"] as? String, let total = data["totalBytes"] as? Int,
              (1...maximumBytes).contains(total), transfers.isEmpty else { return response(error: "导出授权已过期或文件过大") }
        let extensions = ["image/png": "png", "image/gif": "gif", "image/jpeg": "jpg", "video/mp4": "mp4",
                          "video/quicktime": "mov", "video/webm": "webm"]
        guard let ext = extensions[mime] else { return response(error: "暂不支持此文件格式") }
        self.authorization = nil
        let id = UUID().uuidString
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("shiguang-export-\(id)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let supplied = (data["name"] as? String ?? "拾光") as NSString
        let stem = (supplied.lastPathComponent as NSString).deletingPathExtension
        let name = String(stem.prefix(80)).replacingOccurrences(of: "/", with: "-")
        let file = directory.appendingPathComponent((name.isEmpty ? "拾光" : name) + "." + ext)
        guard FileManager.default.createFile(atPath: file.path, contents: nil) else { return response(error: "无法创建导出文件") }
        let handle = try FileHandle(forWritingTo: file)
        transfers[id] = Transfer(id: id, action: authorization.action, mime: mime, expected: total,
                                 file: file, directory: directory, handle: handle)
        return response(id: id)
    }

    private func write(_ data: [String: Any]) throws -> String {
        guard let id = data["id"] as? String, let transfer = transfers[id],
              let encoded = data["encoded"] as? String, encoded.count <= 180_000,
              let bytes = Data(base64Encoded: encoded), !bytes.isEmpty,
              bytes.count <= 128 * 1024, bytes.count <= transfer.expected - transfer.written else {
            return response(error: "导出数据不完整")
        }
        try transfer.handle.write(contentsOf: bytes)
        transfer.written += bytes.count
        return response()
    }

    private func finish(_ data: [String: Any]) throws -> String {
        guard let id = data["id"] as? String, let transfer = transfers[id], transfer.written == transfer.expected else {
            return response(error: "导出文件尚未接收完成")
        }
        try transfer.handle.close()
        transfers.removeValue(forKey: id)
        if transfer.action == "save" { save(transfer) }
        else { share(transfer) }
        return response(id: id)
    }

    private func save(_ transfer: Transfer) {
        Task {
            do {
                if transfer.mime == "video/webm" {
                    complete(transfer, status: "error", message: "此视频格式可通过分享导出，请选择 MP4 保存到相册")
                    return
                }
                var permission = PHPhotoLibrary.authorizationStatus(for: .addOnly)
                if permission == .notDetermined { permission = await PHPhotoLibrary.requestAuthorization(for: .addOnly) }
                guard permission == .authorized || permission == .limited else {
                    complete(transfer, status: "error", message: "未获得保存到照片图库的权限"); return
                }
                let type: PHAssetResourceType = transfer.mime.hasPrefix("video/") ? .video : .photo
                try await PHPhotoLibrary.shared().performChanges {
                    PHAssetCreationRequest.forAsset().addResource(with: type, fileURL: transfer.file, options: nil)
                }
                complete(transfer, status: "success", message: "已保存到照片图库")
            } catch { complete(transfer, status: "error", message: "保存失败，请重试") }
        }
    }

    private func share(_ transfer: Transfer) {
        guard let presenter, presenter.view.window != nil else { complete(transfer, status: "error", message: "无法打开系统分享"); return }
        let sheet = UIActivityViewController(activityItems: [transfer.file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = presenter.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
        sheet.completionWithItemsHandler = { [weak self] _, completed, _, error in
            Task { @MainActor in
                self?.complete(transfer, status: error != nil ? "error" : completed ? "success" : "cancelled",
                               message: error != nil ? "分享失败" : completed ? "分享完成" : "已取消分享")
            }
        }
        presenter.present(sheet, animated: true)
    }

    private func complete(_ transfer: Transfer, status: String, message: String) {
        NSLog("[ShiguangExport] %@ %@", transfer.action, status)
        result?(["id": transfer.id, "action": transfer.action, "status": status, "message": message])
        clean(transfer)
    }

    private func clean(_ transfer: Transfer) {
        try? transfer.handle.close()
        try? FileManager.default.removeItem(at: transfer.directory)
    }
}
