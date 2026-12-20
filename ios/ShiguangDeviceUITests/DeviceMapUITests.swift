import XCTest

final class DeviceMapUITests: XCTestCase {
    func testAppleMapZoomRetainsPlaybackPhotoCount() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "cn.shiguang.album")
        app.launchArguments = ["-shiguang-mobile-map-provider", "apple", "-shiguang-ui-no-recording"]
        app.launch()
        let web = app.webViews.firstMatch
        let play = web.buttons["播放轨迹"].firstMatch
        XCTAssertTrue(play.waitForExistence(timeout: 35))
        let readouts = app.descendants(matching: .any).matching(identifier: "shiguang-map-readouts").firstMatch
        XCTAssertTrue(readouts.waitForExistence(timeout: 40), "Apple native map text did not appear")
        play.tap()
        let zoom = app.buttons["放大地图"].firstMatch
        XCTAssertTrue(zoom.waitForExistence(timeout: 60), "Native map playback zoom did not appear")
        let counter = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[0-9,，]+ *[/／] *[0-9,，]+")).firstMatch
        XCTAssertTrue(counter.waitForExistence(timeout: 15), web.debugDescription)
        let total = counter.label.split(whereSeparator: { $0 == "/" || $0 == "／" }).last?.trimmingCharacters(in: .whitespaces)
        XCTAssertNotNil(total)
        zoom.tap()
        zoom.tap()
        zoom.tap()
        XCTAssertTrue(counter.waitForExistence(timeout: 15))
        XCTAssertEqual(counter.label.split(whereSeparator: { $0 == "/" || $0 == "／" }).last?.trimmingCharacters(in: .whitespaces), total)
        let close = web.buttons["退出轨迹"].firstMatch
        XCTAssertTrue(close.waitForExistence(timeout: 15))
        close.tap()
        XCTAssertTrue(play.waitForExistence(timeout: 15))
    }
}
