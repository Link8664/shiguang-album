import SwiftUI
import Photos
import CoreLocation

@main
struct ShiguangApp: App {
    var body: some Scene {
        WindowGroup { AlbumScreen() }
    }
}

private struct AlbumScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var library = PhotoLibrary()
    @AppStorage("amap-ios-key") private var savedKey: String?
    @AppStorage("amap-ios-consent") private var consent = false
    @State private var online = false
    @State private var draftKey = ""
    @State private var settings = false
    @State private var keyError = ""
    @State private var showExamples = false
    @State private var album = "all"
    @State private var selected: AlbumPhoto?
    @State private var active: AlbumPhoto?
    @State private var near: CLLocationCoordinate2D?
    @State private var viewport: AlbumViewport?
    @State private var log: [String] = []
    @State private var mapReady = false
    @State private var onlineSession = UUID()

    private var defaultKey: String {
        guard let url = Bundle.main.url(forResource: "ios-map-key", withExtension: "txt", subdirectory: "AlbumResources"),
              let value = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return value.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var key: String { savedKey ?? defaultKey }
    private var items: [AlbumPhoto] { showExamples ? examples : library.photos }
    private var shown: [AlbumPhoto] {
        if let viewport {
            return items.filter { $0.coordinate.map(viewport.contains) == true }
        }
        guard let near else { return items }
        let center = CLLocation(latitude: near.latitude, longitude: near.longitude)
        return items.filter {
            guard let p = $0.coordinate else { return false }
            return center.distance(from: CLLocation(latitude: p.latitude, longitude: p.longitude)) <= 20_000
        }
    }
    private var groups: [AlbumGroup] {
        Dictionary(grouping: shown) { Calendar.current.startOfDay(for: $0.date) }
            .sorted(by: { $0.key > $1.key })
            .map { AlbumGroup(day: $0.key, photos: $0.value) }
    }
    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: 2), count: 4)
    }

    var body: some View {
        GeometryReader { proxy in
            VStack(spacing: 0) {
                HStack {
                    Text("拾光").font(.headline)
                    Spacer()
                    if library.hasAccess {
                        Menu(album == "all" || showExamples ? "相册" : library.albums.first { $0.id == album }?.title ?? "相册") {
                            ForEach(library.albums) { item in
                                Button(item.title) {
                                    album = item.id
                                    showExamples = false
                                    clearArea()
                                    active = nil
                                    Task { await library.refresh(album: album) }
                                }
                            }
                            Button("示例相册") { showExamples = true; clearArea(); active = nil }
                        }
                    }
                    Button {
                        draftKey = key
                        keyError = ""
                        settings = true
                    } label: { Image(systemName: "ellipsis.circle").font(.title2) }
                    .accessibilityLabel("地图与相册设置")
                }
                .padding(.horizontal, 16).frame(height: 46)
                if !library.hasAccess && !showExamples {
                    Spacer()
                    Text("打开照片图库").font(.title2.bold())
                    Text("在设备上按日期和拍摄地点浏览。").foregroundStyle(.secondary).padding(8)
                    Button("允许读取照片") { Task { await library.request() } }.buttonStyle(.borderedProminent)
                    if library.authorization == .denied || library.authorization == .restricted {
                        if let url = URL(string: UIApplication.openSettingsURLString) {
                            Link("打开系统设置", destination: url).padding()
                        }
                    }
                    Button("浏览示例相册") { showExamples = true }.padding()
                    Spacer()
                } else {
                    let current = active ?? shown.first { $0.coordinate != nil }
                    ZStack(alignment: .bottomLeading) {
                        #if SHIGUANG_OFFLINE
                        LocalMap(photos: shown, active: current, onSelect: select)
                        #else
                        if online && !key.isEmpty && consent {
                            AlbumMap(key: key, photos: Array(items.filter { $0.coordinate != nil }.prefix(1_000)),
                                     active: near == nil && viewport == nil ? current : nil, onSelect: select,
                                     onViewport: { viewport = $0; near = nil; active = nil }, onLog: record)
                                .id(onlineSession)
                        } else {
                            LocalMap(photos: shown, active: current, onSelect: select)
                        }
                        #endif
                    }
                    .frame(height: proxy.size.height * 0.40)
                    HStack {
                        Text(active.map { $0.date.formatted(.dateTime.year().month().day()) } ?? "\(shown.count) 张照片")
                            .font(.headline)
                        Spacer()
                        if near != nil || viewport != nil { Button("清除地图筛选") { clearArea(); active = nil }.font(.footnote) }
                    }
                    .padding(.horizontal, 14).frame(height: 48)
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 4, pinnedViews: [.sectionHeaders]) {
                            ForEach(groups) { group in
                                Section {
                                    LazyVGrid(columns: columns, spacing: 2) {
                                        ForEach(group.photos) { photo in
                                            Button { selected = photo } label: {
                                                AlbumImage(photo: photo)
                                                    .frame(height: max(68, (proxy.size.width - 6) / 4))
                                                    .clipped()
                                            }
                                            .buttonStyle(.plain)
                                            .accessibilityLabel(photo.date.formatted(date: .abbreviated, time: .shortened))
                                            .background(visiblePosition(photo))
                                        }
                                    }
                                } header: {
                                    Text(group.day.formatted(.dateTime.month().day().weekday()))
                                        .font(.subheadline.weight(.medium))
                                        .frame(maxWidth: .infinity, alignment: .leading).padding(10).background(.background)
                                }
                            }
                        }
                        .padding(.bottom, 8)
                    }
                    .coordinateSpace(name: "album-scroll")
                    .onPreferenceChange(PhotoOffsets.self) { offsets in
                        guard near == nil && viewport == nil else { return }
                        let first = offsets.filter { $0.value >= -70 && $0.value < 300 }.min { $0.value < $1.value }?.key
                        if let first, let photo = shown.first(where: { $0.id == first }), active?.id != photo.id { active = photo }
                    }
                    .overlay { if library.isLoading && !showExamples { ProgressView() } }
                }
            }
        }
        .task { await library.refresh(album: album) }
        .onChange(of: scenePhase) { phase in
            if phase == .active { Task { await library.refresh(album: album) } }
        }
        .sheet(item: $selected) { photo in
            NavigationStack {
                ScrollView {
                    AlbumImage(photo: photo, full: true).frame(minHeight: 320)
                    Text(photo.date.formatted(date: .long, time: .shortened)).padding()
                }
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { selected = nil } } }
            }
        }
        .sheet(isPresented: $settings) { configuration }
    }

    private var configuration: some View {
        NavigationStack {
            Form {
                #if SHIGUANG_OFFLINE
                Section("地图") {
                    Text("当前构建使用内置离线地图。")
                }
                #else
                Section("高德 iOS Key") {
                    SecureField("填写 iOS 平台 Key", text: $draftKey).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("保存 Key") {
                        let value = draftKey.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard value.range(of: "^[0-9a-fA-F]{32}$", options: .regularExpression) != nil else {
                            keyError = "请输入 32 位 iOS Key"
                            return
                        }
                        online = false
                        savedKey = value
                        keyError = ""
                        record("已保存 iOS Key · 本机")
                    }
                    Button("清除 Key", role: .destructive) { online = false; savedKey = ""; draftKey = ""; keyError = "" }
                    if !keyError.isEmpty { Text(keyError).foregroundStyle(.red) }
                    Text("Bundle ID  \(Bundle.main.bundleIdentifier ?? "cn.shiguang.album")").font(.footnote)
                }
                Section("在线地图") {
                    if let url = URL(string: "https://lbs.amap.com/pages/privacy/") {
                        Link("高德开放平台隐私权政策", destination: url)
                    }
                    Text("高德软件有限公司提供底图 SDK。开启后会连接高德，并按其政策处理网络、设备和地图视口信息。照片和原始坐标在设备上处理。")
                    Toggle("同意使用高德地图 SDK", isOn: $consent)
                        .onChange(of: consent) { if !$0 { online = false } }
                    Toggle("使用高德地图", isOn: $online).disabled(!consent || key.isEmpty)
                        .onChange(of: online) { enabled in
                            guard enabled else { return }
                            mapReady = false
                            onlineSession = UUID()
                            let session = onlineSession
                            Task {
                                try? await Task.sleep(for: .seconds(20))
                                if online && !mapReady && onlineSession == session {
                                    record("底图 20 秒未完成 · 已切换离线地图")
                                    online = false
                                }
                            }
                        }
                }
                Section("地图诊断") {
                    if log.isEmpty { Text("本次会话暂无记录").foregroundStyle(.secondary) }
                    ForEach(Array(log.enumerated()), id: \.offset) { _, line in Text(line).font(.footnote) }
                    if !log.isEmpty { Button("复制日志") { UIPasteboard.general.string = log.joined(separator: "\n") } }
                }
                #endif
            }
            .navigationTitle("设置")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { settings = false } } }
        }
    }

    private func select(_ location: CLLocationCoordinate2D) { active = nil; viewport = nil; near = location }
    private func clearArea() { near = nil; viewport = nil }

    private func record(_ message: String) {
        let line = "[\(Date().formatted(date: .omitted, time: .standard))] \(message)"
        log = Array((log + [line]).suffix(30))
        if message.contains("底图完成") { mapReady = true }
    }

    private func visiblePosition(_ photo: AlbumPhoto) -> some View {
        GeometryReader { frame in
            Color.clear.preference(key: PhotoOffsets.self, value: [photo.id: frame.frame(in: .named("album-scroll")).minY])
        }
    }
}

private struct PhotoOffsets: PreferenceKey {
    static let defaultValue: [String: CGFloat] = [:]
    static func reduce(value: inout [String: CGFloat], nextValue: () -> [String: CGFloat]) {
        value.merge(nextValue(), uniquingKeysWith: { _, new in new })
    }
}

private let examples: [AlbumPhoto] = [
    ("kyoto-temple", 35.005, 135.778), ("kyoto-street", 35.027, 135.768),
    ("fuji-lake", 35.517, 138.752), ("fuji-town", 35.501, 138.801),
    ("tokyo-night", 35.659, 139.701), ("tokyo-street", 35.715, 139.797),
].enumerated().map { index, item in
    AlbumPhoto(id: item.0, date: Date(timeIntervalSince1970: 1_735_689_600 - Double(index / 2) * 86_400 * 30),
               coordinate: CLLocationCoordinate2D(latitude: item.1, longitude: item.2), asset: nil, example: item.0)
}
