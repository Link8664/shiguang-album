import XCTest

final class SharedAlbumUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "cn.shiguang.album")

    override func setUpWithError() throws {
        continueAfterFailure = false
        app.launchArguments = ["-shiguang-mobile-map-provider", "offline"]
        app.launch()
    }

    private var web: XCUIElement { app.webViews.firstMatch }

    private func button(_ label: String) -> XCUIElement {
        web.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func tap(_ label: String, timeout: TimeInterval = 15) {
        let control = button(label)
        XCTAssertTrue(control.waitForExistence(timeout: timeout), "Missing control: \(label)")
        control.tap()
    }

    private func selectSample() {
        XCTAssertTrue(web.waitForExistence(timeout: 30))
        if button("选择相册").waitForExistence(timeout: 15) { tap("选择相册") }
        let sample = web.switches.matching(NSPredicate(format: "label BEGINSWITH %@", "京都慢行")).firstMatch
        for _ in 0..<8 where !sample.exists || !sample.isHittable { web.swipeUp() }
        XCTAssertTrue(sample.waitForExistence(timeout: 10), web.debugDescription)
        sample.tap()
        XCTAssertTrue(button("选择起止日期").waitForExistence(timeout: 20))
    }

    private func selectAllPhotos() {
        XCTAssertTrue(web.waitForExistence(timeout: 30))
        if button("选择相册").waitForExistence(timeout: 15) { tap("选择相册") }
        let allPhotos = web.switches.matching(NSPredicate(format: "label BEGINSWITH %@", "所有照片")).firstMatch
        XCTAssertTrue(allPhotos.waitForExistence(timeout: 20), web.debugDescription)
        allPhotos.tap()
        XCTAssertTrue(button("选择起止日期").waitForExistence(timeout: 20))
    }

    private func reveal(_ element: XCUIElement, attempts: Int = 10) {
        for _ in 0..<attempts where !element.isHittable {
            let start = web.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.78))
            let end = web.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.26))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(element.exists && element.isHittable, web.debugDescription)
    }

    private func openSetting(_ label: String) {
        let control = web.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch
        reveal(control)
        control.tap()
    }

    private func evidence(_ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    private func setPlaybackRecordingForTest(_ enabled: Bool) -> Bool {
        tap("设置")
        let recording = web.switches["回放时同步生成视频"]
        let supported = recording.waitForExistence(timeout: 5)
        var previouslyEnabled = false
        if supported {
            reveal(recording)
            previouslyEnabled = recording.value as? String == "1"
            if previouslyEnabled != enabled { recording.tap() }
        }
        tap("返回")
        return previouslyEnabled
    }

    func testOfflineAlbumNavigationAndPlayback() {
        selectSample()
        let photo = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "查看照片：")).firstMatch
        XCTAssertTrue(photo.waitForExistence(timeout: 15))
        photo.tap()
        tap("关闭照片预览")

        tap("选择起止日期")
        XCTAssertTrue(web.staticTexts["选择拍摄日期"].waitForExistence(timeout: 10))
        tap("全部日期")

        let wasRecording = setPlaybackRecordingForTest(false)
        tap("播放轨迹")
        XCTAssertTrue(button("退出轨迹").waitForExistence(timeout: 12))
        tap("退出轨迹")
        if wasRecording { _ = setPlaybackRecordingForTest(true) }

        tap("打开回忆与地点相册")
        XCTAssertTrue(web.staticTexts["地点相册"].waitForExistence(timeout: 15))
        tap("返回地图")

        tap("设置")
        XCTAssertTrue(web.staticTexts["设置"].waitForExistence(timeout: 12))
        let road = web.buttons.matching(NSPredicate(format: "label CONTAINS %@", "离线路网")).firstMatch
        for _ in 0..<5 where !road.exists || !road.isHittable { web.swipeUp() }
        if road.exists && road.isHittable {
            road.tap()
            tap("关闭离线路网")
        }
        tap("返回")
        XCTAssertTrue(button("播放轨迹").waitForExistence(timeout: 12))
    }

    func testPlaybackRetainsTripScopeWhenZooming() {
        selectSample()
        _ = setPlaybackRecordingForTest(false)
        tap("播放轨迹")
        XCTAssertTrue(button("暂停轨迹").waitForExistence(timeout: 20))
        XCTAssertTrue(web.sliders["轨迹播放进度"].waitForExistence(timeout: 20))
        let counter = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[0-9,]+ / [0-9,]+")).firstMatch
        XCTAssertTrue(counter.waitForExistence(timeout: 10), web.debugDescription)
        let tripTotal = counter.label.components(separatedBy: " / ").last ?? ""
        XCTAssertGreaterThan(Int(tripTotal.replacingOccurrences(of: ",", with: "")) ?? 0, 1)

        // An aria-pressed toggle can be a Switch in WebKit's accessibility tree.
        let fullscreen = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "全屏地图")).firstMatch
        let expandAlbum = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "展开相册")).firstMatch
        if !expandAlbum.exists {
            XCTAssertTrue(fullscreen.waitForExistence(timeout: 10), web.debugDescription)
            fullscreen.tap()
        }
        XCTAssertTrue(expandAlbum.waitForExistence(timeout: 10), web.debugDescription)
        let map = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "照片地理位置热力图")).firstMatch
        let pinchSurface = map.exists && map.frame.height > 200 ? map : web
        pinchSurface.pinch(withScale: 2.5, velocity: 2.0)
        XCTAssertTrue(button("退出轨迹").exists)
        XCTAssertEqual(counter.label.components(separatedBy: " / ").last, tripTotal)
        pinchSurface.pinch(withScale: 0.45, velocity: -2.0)
        XCTAssertTrue(button("退出轨迹").exists)
        XCTAssertEqual(counter.label.components(separatedBy: " / ").last, tripTotal)
        evidence("Playback scope preserved after pinch zoom")
        expandAlbum.tap()
        XCTAssertEqual(counter.label.components(separatedBy: " / ").last, tripTotal)
        tap("退出轨迹")
        _ = setPlaybackRecordingForTest(true)
    }

    func testMapTextPreferencesSurviveLocalOriginChange() {
        app.terminate()
        app.launchArguments += ["-shiguang-ui-web-port", "49322"]
        app.launch()
        selectSample()
        tap("设置")
        openSetting("地图文字样式")

        func toggle(_ label: String) -> XCUIElement {
            web.switches.matching(NSPredicate(format: "label == %@", label)).firstMatch
        }
        func select(_ label: String) {
            let control = toggle(label)
            reveal(control)
            control.tap()
        }
        select("日期")
        select("印章边框")
        select("繁體")
        select("竖排")
        let size = web.sliders.matching(NSPredicate(format: "label BEGINSWITH %@", "字号 ")).firstMatch
        reveal(size)
        size.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5)).tap()
        let savedSize = size.value as? String
        let x = web.sliders.matching(NSPredicate(format: "label BEGINSWITH %@", "水平位置 ")).firstMatch
        reveal(x)
        x.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).tap()
        let savedX = x.value as? String
        XCTAssertNotNil(savedSize)
        XCTAssertNotNil(savedX)
        tap("关闭地图文字样式")
        tap("返回")
        app.terminate()

        app.launchArguments = ["-shiguang-mobile-map-provider", "offline", "-shiguang-ui-web-port", "49323"]
        app.launch()
        selectSample()
        tap("设置")
        openSetting("地图文字样式")
        select("日期")
        XCTAssertEqual(toggle("印章边框").value as? String, "1")
        XCTAssertEqual(toggle("繁體").value as? String, "1")
        XCTAssertEqual(toggle("竖排").value as? String, "1")
        XCTAssertEqual(size.value as? String, savedSize)
        XCTAssertEqual(x.value as? String, savedX)
        evidence("Custom map text survives local origin change")
        tap("关闭地图文字样式")
        tap("返回")
    }

    func testPosterCanBeGenerated() {
        selectSample()
        tap("制作分享海报")
        XCTAssertTrue(web.staticTexts["制作海报"].waitForExistence(timeout: 20))
        let png = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "图片 PNG")).firstMatch
        for _ in 0..<12 where !png.isHittable {
            let start = web.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.82))
            let end = web.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.18))
            start.press(forDuration: 0.02, thenDragTo: end)
        }
        XCTAssertTrue(png.exists, web.debugDescription)
        png.tap()
        let generate = button("生成海报")
        XCTAssertTrue(generate.waitForExistence(timeout: 30), web.debugDescription)
        let ready = NSPredicate(format: "enabled == true")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: generate)], timeout: 90), .completed)
        generate.tap()
        XCTAssertTrue(button("保存到相册").waitForExistence(timeout: 60))
        tap("保存到相册")
        XCTAssertTrue(web.staticTexts["保存前确认"].waitForExistence(timeout: 15))
        tap("确认保存")
        XCTAssertTrue(web.staticTexts["已保存到照片图库"].waitForExistence(timeout: 45))
        evidence("Poster saved to Photos")
    }

    func testPosterVideoCanBeGeneratedAndSaved() {
        selectSample()
        generateAndSavePosterVideo()
    }

    func testAppleMapPosterVideoCanBeGenerated() throws {
        app.terminate()
        app.launchArguments = ["-shiguang-mobile-map-provider", "apple", "-shiguang-ui-no-recording"]
        app.launch()
        selectSample()
        guard app.buttons["放大地图"].waitForExistence(timeout: 45) else {
            throw XCTSkip("Apple MapKit tiles are unavailable in the test simulator")
        }
        generateAndSavePosterVideo()
    }

    private func generateAndSavePosterVideo() {
        tap("制作分享海报")
        XCTAssertTrue(web.staticTexts["制作海报"].waitForExistence(timeout: 20))
        let generate = button("生成视频")
        if !generate.exists {
            let video = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "视频 短片")).firstMatch
            for _ in 0..<16 where !video.isHittable {
                let start = web.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.82))
                let end = web.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.18))
                start.press(forDuration: 0.02, thenDragTo: end)
            }
            XCTAssertTrue(video.isHittable, web.debugDescription)
            video.tap()
        }
        XCTAssertTrue(generate.waitForExistence(timeout: 30), web.debugDescription)
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: generate)], timeout: 90), .completed)
        generate.tap()
        XCTAssertTrue(button("保存到相册").waitForExistence(timeout: 180), web.debugDescription)
        evidence("Poster video generated")
        tap("保存到相册")
        XCTAssertTrue(web.staticTexts["保存前确认"].waitForExistence(timeout: 15))
        tap("确认保存")
        XCTAssertTrue(web.staticTexts["已保存到照片图库"].waitForExistence(timeout: 45), web.debugDescription)
        evidence("Poster video saved to Photos")
    }

    // PrepareRoadFixtures.swift supplies a real short walking route in W65_N30.rd5.
    // Preinstall the two synthetic images into the test simulator's PhotoKit library.
    func testOfflineRoadDownloadAndWalkingCache() {
        selectAllPhotos()
        tap("设置")
        openSetting("离线路网")
        XCTAssertTrue(web.staticTexts["离线路网"].waitForExistence(timeout: 15))

        let remove = button("移除 W65_N30.rd5")
        // Repeatable in the test simulator, including a previous completed test run.
        if remove.waitForExistence(timeout: 3) {
            reveal(remove)
            remove.tap()
            tap("确认移除")
            let removed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: remove)
            XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 15), .completed)
        }

        // WebKit exposes aria-haspopup buttons as accessibility Other, not Button.
        let area = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "常用区域，当前选择")).firstMatch
        XCTAssertTrue(area.waitForExistence(timeout: 20), web.debugDescription)
        reveal(area)
        if !area.label.contains("-64.") {
            area.tap()
            let bermuda = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "32.", "-64.")).firstMatch
            XCTAssertTrue(bermuda.waitForExistence(timeout: 20), web.debugDescription)
            reveal(bermuda)
            bermuda.tap()
        }
        let selected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "-64."), object: area)
        XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 10), .completed, "Expected synthetic Bermuda road area, got \(area.label)")

        tap("下载")
        XCTAssertTrue(remove.waitForExistence(timeout: 90), "Road download/installation did not finish. \(web.debugDescription)")
        evidence("W65_N30 road network downloaded")
        tap("关闭离线路网")

        openSetting("缓存管理")
        let match = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "只匹配步行路线")).firstMatch
        reveal(match)
        match.tap()
        XCTAssertTrue(web.staticTexts["已加入后台补全"].waitForExistence(timeout: 20), web.debugDescription)
        let processed = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "已处理 [1-9][0-9,]* / [0-9,]+ 张")).firstMatch
        XCTAssertTrue(processed.waitForExistence(timeout: 90), "Backfill did not report a successful walking route. \(web.debugDescription)")
        evidence("Walking route backfill progress")
        tap("关闭缓存管理")

        openSetting("离线路网")
        let counted = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[1-9][0-9,]* 条 · .* KB|[1-9][0-9,]* 条 · .* B|[1-9][0-9,]* 条 · .* MB")).firstMatch
        XCTAssertTrue(counted.waitForExistence(timeout: 20), "Walking route cache remains empty. \(web.debugDescription)")
        let clear = button("清除结果缓存")
        reveal(clear)
        evidence("Offline walking route cache persisted")
        clear.tap()
        tap("确认清除")
        XCTAssertTrue(web.staticTexts["0 条 · 0 B"].waitForExistence(timeout: 15), web.debugDescription)
        XCTAssertTrue(remove.exists, "Clearing results must keep the downloaded road network")
        tap("关闭离线路网")
        tap("返回")
    }

    // This simulator library contains only the public sample photographs.
    func testHistoricalWeatherConsentAndCache() {
        selectAllPhotos()
        tap("设置")
        let weather = web.switches["历史天气与后台缓存"]
        reveal(weather)
        let alreadyEnabled = weather.value as? String == "1"
        if !alreadyEnabled {
            weather.tap()
            let alert = app.alerts["启用历史天气"]
            XCTAssertTrue(alert.waitForExistence(timeout: 10), app.debugDescription)
            alert.buttons["同意并启用"].tap()
        }
        tap("返回")
        tap("设置")
        openSetting("缓存管理")
        XCTAssertTrue(web.staticTexts["天气缓存（地点/日）"].waitForExistence(timeout: 15))
        let cached = XCTNSPredicateExpectation(predicate: NSPredicate { [weak self] _, _ in
            guard let self else { return false }
            let labels = self.web.staticTexts.allElementsBoundByIndex.map(\.label)
            guard let metric = labels.firstIndex(of: "天气缓存（地点/日）"), labels.indices.contains(metric + 1) else { return false }
            return labels[metric + 1].range(of: #"^[1-9][0-9,]* 条$"#, options: .regularExpression) != nil
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [cached], timeout: 60), .completed, "No historical weather result was cached. \(web.debugDescription)")
        evidence("Historical weather cached on device")
        tap("关闭缓存管理")
        if !alreadyEnabled {
            reveal(weather)
            weather.tap()
        }
        tap("返回")
    }

}
