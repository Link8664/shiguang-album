import AVFoundation
import ReplayKit
import UIKit
import WebKit

/// Records only the app's video frames. Paused playback and map loading
/// are removed from the output timeline before it is saved or shared.
@MainActor
final class MobilePlaybackRecorder: NSObject, WKScriptMessageHandler {
    static let script = """
    (() => {
      const send = data => window.webkit.messageHandlers.albumReplay.postMessage(data);
      window.AlbumReplay = {
        update:(path,id,sequence,phase) => send({path,id,sequence,phase}),
        exportMovie:(path,id,action) => send({path,id,action})
      };
    })();
    """

    private final class Movie {
        let id: Int
        let directory: URL
        let url: URL
        private let queue = DispatchQueue(label: "cn.shiguang.replay-writer")
        private var writer: AVAssetWriter?
        private var input: AVAssetWriterInput?
        private var adapter: AVAssetWriterInputPixelBufferAdaptor?
        private var previousSample: CMTime?
        private var presentation = CMTime.zero
        private var frameCount = 0
        private var running = true

        init(id: Int) throws {
            self.id = id
            directory = FileManager.default.temporaryDirectory.appendingPathComponent("shiguang-replay-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            url = directory.appendingPathComponent("拾光轨迹.mp4")
        }

        func setRunning(_ value: Bool) {
            queue.sync {
                if value != running { previousSample = nil }
                running = value
            }
        }

        func append(_ sample: CMSampleBuffer) {
            queue.sync {
                guard running, let buffer = CMSampleBufferGetImageBuffer(sample) else { return }
                if writer == nil {
                    let width = CVPixelBufferGetWidth(buffer)
                    let height = CVPixelBufferGetHeight(buffer)
                    guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mp4) else { return }
                    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
                        AVVideoCodecKey: AVVideoCodecType.h264,
                        AVVideoWidthKey: width,
                        AVVideoHeightKey: height,
                        AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 5_000_000,
                                                           AVVideoExpectedSourceFrameRateKey: 24],
                    ])
                    input.expectsMediaDataInRealTime = true
                    guard writer.canAdd(input) else { return }
                    writer.add(input)
                    let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
                    guard writer.startWriting() else { return }
                    writer.startSession(atSourceTime: .zero)
                    self.writer = writer
                    self.input = input
                    self.adapter = adapter
                }
                guard let adapter, input?.isReadyForMoreMediaData == true, writer?.status == .writing else { return }
                let sampleTime = CMSampleBufferGetPresentationTimeStamp(sample)
                if let previousSample {
                    let difference = CMTimeSubtract(sampleTime, previousSample)
                    guard difference.seconds >= 1.0 / 24 else { return }
                    presentation = CMTimeAdd(presentation, CMTime(seconds: min(difference.seconds, 1), preferredTimescale: 600))
                } else if frameCount > 0 {
                    presentation = CMTimeAdd(presentation, CMTime(value: 1, timescale: 24))
                }
                if adapter.append(buffer, withPresentationTime: presentation) {
                    frameCount += 1
                    previousSample = sampleTime
                }
            }
        }

        func finish(_ completion: @escaping (Bool) -> Void) {
            queue.async {
                self.running = false
                guard let writer = self.writer, let input = self.input, self.frameCount >= 2, writer.status == .writing else {
                    self.writer?.cancelWriting()
                    completion(false)
                    return
                }
                input.markAsFinished()
                writer.endSession(atSourceTime: CMTimeAdd(self.presentation, CMTime(value: 1, timescale: 24)))
                writer.finishWriting { completion(writer.status == .completed) }
            }
        }

        func discard() {
            queue.async {
                self.running = false
                if self.writer?.status == .writing { self.writer?.cancelWriting() }
                try? FileManager.default.removeItem(at: self.directory)
            }
        }
    }

    private let recorder = RPScreenRecorder.shared()
    private var active: Movie?
    private var finished: Movie?
    private var starting = false
    private var ending: Bool?
    private var lastSequence = 0
    var validate: ((URL, String) -> Bool)?
    var event: ((String, [String: Any]) -> Void)?
    var export: ((URL, String, String) -> Void)?

    var available: Bool { recorder.isAvailable }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
              let value = message.body as? [String: Any], let path = value["path"] as? String,
              validate?(url, path) == true, let id = value["id"] as? Int, id > 0 else { return }
        if let action = value["action"] as? String, ["save", "share"].contains(action) {
            if let finished, finished.id == id, FileManager.default.fileExists(atPath: finished.url.path) {
                export?(finished.url, "replay-\(id)", action)
            } else {
                event?("album-export-result", ["id": "replay-\(id)", "action": action, "status": "error", "message": "回放视频已失效，请重新播放"])
            }
            return
        }
        guard let sequence = value["sequence"] as? Int, sequence > lastSequence,
              let phase = value["phase"] as? String else { return }
        lastSequence = sequence
        switch phase {
        case "run":
            if active?.id == id { active?.setRunning(true) }
            else { start(id) }
        case "hold":
            if active?.id == id { active?.setRunning(false) }
        case "finish":
            if active?.id == id { stop(keep: true) }
        case "discard":
            if active?.id == id { stop(keep: false) }
            if finished?.id == id { finished?.discard(); finished = nil }
        default: break
        }
    }

    private func start(_ id: Int) {
        guard recorder.isAvailable, active == nil, !recorder.isRecording else {
            publish(id, "error", "系统录屏暂不可用，请关闭其他录屏后重试"); return
        }
        guard let movie = try? Movie(id: id) else { publish(id, "error", "无法创建回放视频"); return }
        finished?.discard()
        finished = nil
        active = movie
        starting = true
        ending = nil
        recorder.isMicrophoneEnabled = false
        recorder.startCapture(handler: { [weak movie] sample, type, error in
            if type == .video, error == nil { movie?.append(sample) }
        }) { [weak self, weak movie] error in
            Task { @MainActor in
                guard let self, let movie, self.active === movie else { return }
                self.starting = false
                if error != nil {
                    movie.discard()
                    self.active = nil
                    self.ending = nil
                    self.publish(id, "error", "系统录屏未启动，请重新播放")
                    return
                }
                self.publish(id, "recording", "正在生成回放视频")
                if let keep = self.ending { self.ending = nil; self.stop(keep: keep) }
            }
        }
    }

    private func stop(keep: Bool) {
        guard let movie = active else { return }
        movie.setRunning(false)
        if starting { ending = keep; return }
        if ending != nil {
            if !keep { ending = false }
            return
        }
        ending = keep
        if keep { publish(movie.id, "finalizing", "正在封装回放视频…") }
        recorder.stopCapture { [weak self, weak movie] error in
            Task { @MainActor in
                guard let self, let movie, self.active === movie else { return }
                let keep = self.ending == true && error == nil
                if keep {
                    movie.finish { [weak self, weak movie] success in
                        Task { @MainActor in
                            guard let self, let movie, self.active === movie else { return }
                            self.active = nil
                            let accepted = success && self.ending == true
                            self.ending = nil
                            if accepted { self.finished = movie; self.publish(movie.id, "ready", "回放视频已生成") }
                            else { movie.discard() }
                            if !success { self.publish(movie.id, "error", "回放视频生成失败") }
                        }
                    }
                } else {
                    movie.discard()
                    self.active = nil
                    self.ending = nil
                }
            }
        }
    }

    func reset() {
        stop(keep: false)
        finished?.discard()
        finished = nil
        lastSequence = 0
    }

    private func publish(_ id: Int, _ status: String, _ message: String) {
        event?("album-replay-video", ["id": id, "status": status, "message": message])
    }
}
