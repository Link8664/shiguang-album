import Foundation
import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

@MainActor
final class MobileArtwork: NSObject, PHPickerViewControllerDelegate, UIDocumentPickerDelegate {
    enum Kind: String {
        case avatar = "trail-avatar"
        case cover = "privacy-cover"
    }

    private let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("ShiguangArtwork", isDirectory: true)
    private var picking: Kind?
    weak var presenter: UIViewController?
    var event: ((String, Any) -> Void)?

    private func file(_ kind: Kind) -> URL { folder.appendingPathComponent(kind.rawValue) }

    func revision(_ kind: Kind) -> Int {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: file(kind).path),
              let date = attributes[.modificationDate] as? Date else { return 0 }
        return Int(date.timeIntervalSince1970 * 1000)
    }

    func bytes(_ kind: Kind) -> (Data, String)? {
        guard let data = try? Data(contentsOf: file(kind)), !data.isEmpty else { return nil }
        return (data, data.starts(with: Data("GIF8".utf8)) ? "image/gif" : "image/jpeg")
    }

    func choose(_ kind: Kind) {
        guard let presenter, presenter.presentedViewController == nil else { return }
        picking = kind
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = 1
        configuration.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        presenter.present(picker, animated: true)
    }

    func chooseGIF() {
        guard let presenter, presenter.presentedViewController == nil else { return }
        picking = .avatar
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.gif], asCopy: true)
        picker.delegate = self
        presenter.present(picker, animated: true)
    }

    func remove(_ kind: Kind) {
        let url = file(kind)
        if FileManager.default.fileExists(atPath: url.path) {
            do { try FileManager.default.removeItem(at: url) }
            catch { fail(kind, "无法移除此图片"); return }
        }
        event?("album-\(kind.rawValue)-removed", true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let kind = picking else { return }
        picking = nil
        guard let provider = results.first?.itemProvider else { return }
        provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { [weak self] data, _ in
            Task { @MainActor in
                guard let self else { return }
                if let data { self.save(data, kind: kind, gif: false) }
                else { self.fail(kind, "无法读取所选图片") }
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        picking = nil
        guard let url = urls.first else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let attributes = try? url.resourceValues(forKeys: [.fileSizeKey]),
              let size = attributes.fileSize, size <= 12 * 1024 * 1024,
              let data = try? Data(contentsOf: url) else { fail(.avatar, "请选择小于 12 MB 的 GIF"); return }
        save(data, kind: .avatar, gif: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { picking = nil }

    private func save(_ data: Data, kind: Kind, gif: Bool) {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0 else {
            fail(kind, "图片格式无法读取"); return
        }
        let result: Data
        if gif {
            guard CGImageSourceGetType(source) == UTType.gif.identifier as CFString,
                  CGImageSourceGetCount(source) <= 300,
                  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let width = properties[kCGImagePropertyPixelWidth] as? Int,
                  let height = properties[kCGImagePropertyPixelHeight] as? Int,
                  width <= 1024, height <= 1024 else {
                fail(kind, "请选择最大 1024 像素、300 帧以内的 GIF"); return
            }
            result = data
        } else {
            let settings: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 800
            ]
            guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, settings as CFDictionary),
                  let encoded = UIImage(cgImage: image).jpegData(compressionQuality: 0.86) else {
                fail(kind, "无法处理所选图片"); return
            }
            result = encoded
        }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try result.write(to: file(kind), options: .atomic)
            event?("album-\(kind.rawValue)-saved", kind == .cover ? revision(kind) as Any : true)
        } catch { fail(kind, "无法保存所选图片") }
    }

    private func fail(_ kind: Kind, _ message: String) {
        event?("album-\(kind.rawValue)-error", message)
    }
}
