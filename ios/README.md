# 拾光 iOS

拾光 iOS 1.0.49 版使用 `android/web` 中与 Android 共用的相册、随机回忆卡片墙、双指捏合照片墙、15,663 首离线古诗词背景与全文阅读、叠影双曝、地点整理、筛选、地图回放、镜头雨滴天气特效、文字样式和海报编辑界面。Bundle ID 为 `cn.shiguang.album`，支持 iOS 16 及以上版本。PhotoKit 读取已授权的系统照片，照片索引、缩略图和作品在手机上处理。尚未下载到手机的 iCloud 原片可能无法生成离线预览。

## 地图与离线功能

首次打开默认使用苹果原生地图。设置中可随时切换**苹果地图、谷歌地图、高德地图或离线地图**，并记住当前选择。谷歌地图在独立隔离 `WKWebView` 中运行，支持中国大陆 WGS-84 ↔ GCJ-02 纠偏、6 项底图元素自定义与内置热力图图层。

- 原生地图支持照片热区、照片气泡、搜索、设备定位、轨迹回放、缩放、镜头雨滴/雪花/光晕/雾气特效与地图文字布局。
- 卡片滑切、下拉刷新、双指捏合进回忆墙/当天相片墙以及轨迹移动均接入 iOS 原生 CoreHaptics（Taptic Engine）触感反馈，支持在设置与回放选项中独立开关。
- 苹果地图、谷歌地图与高德地图均提供标准和卫星两种地图样式。样式选择保存在本机，海报和视频沿用所选样式。
- 回放按照片分布自动取景，跨城时平滑拉远并恢复目的地视角。同城连接采用实线，跨城交通标记可以保存。设置和回放选项均可关闭自动取景。明显的镜头切换会优先等待新底图，等待有时间上限。
- 回放默认沿步行道路匹配。在「离线路网」中下载或导入 BRouter 版本 11 的 `.rd5` 文件。iOS 与 Android 使用同一 BRouter 1.7.10 引擎、步行和驾车配置，算路及结果缓存均在本机完成。
- 历史天气经用户授权后，通过 Open-Meteo 按约 0.1° 的区域及拍摄地当地日期查询逐小时数据，结果保存在本机。位置索引、地址、天气和步行路线可在缓存管理中查看、暂停、补全及清理。iOS 后台补全利用系统允许的执行时间，并在重新打开时继续。
- 照片地址优先通过 Apple MapKit/系统地理编码查询。当已单独授权高德备用服务时，苹果无结果可使用高德逆地理编码。生日标记通过经授权的系统日历读取。
- 海报可生成图片、GIF 和设备支持的视频格式，使用 PhotoKit 保存或通过系统分享。回放同步视频使用 ReplayKit，系统可能要求确认录屏。
- 地图文字、回放、主题及其他界面设置持久保存在应用容器中。使用相同 Bundle ID 覆盖安装时保留已保存的设置。
- iOS 17 及以上支持 WidgetKit 足迹地图小组件。长按主屏幕添加「拾光足迹地图」，再编辑相册、时间、地区及热力/足迹等配置。系统调度小组件刷新。使用 App Group 时主应用会共享约 500 米精度的位置摘要，也支持已有照片授权下的本机 PhotoKit 读取方式。

## 高德配置

高德 SDK 的 iOS Key 必须与 Bundle ID 对应。可以在 `Shiguang/AlbumResources/ios-map-key.txt` 放置内置 Key。应用设置提供内置 Key、自定义 Key 和停用高德功能。此 Key 文件已加入 Git 忽略规则，个人配置包中的内置 Key 可从安装包中读取。

## 构建与签名

在已安装完整 Xcode 的 Mac 上，从项目根目录执行：

```bash
npm ci
brew install openjdk@21 maven cocoapods
bash ios/BRouter/build.sh
cd ios
pod install
open Shiguang.xcworkspace
```

BRouter 构建脚本校验官方依赖源码并生成 iPhone/模拟器原生静态库。具体见 [BRouter iOS 构建说明](BRouter/README.md)。首次后复用 `ios/build/brouter-native` 下的产物。

- **Shiguang** 为真机开发与正式构建 scheme，包含 Apple MapKit、高德地图、高德地址搜索、BRouter 和 WidgetKit。
- **Shiguang Shared** 为 Apple Silicon 模拟器 scheme，运行相同相册功能和离线路由，在线底图使用 Apple MapKit。
- **Shiguang Offline** 保留早期 SwiftUI 离线原型，日常开发请选择前两个 scheme。

在 Xcode 的 Signing & Capabilities 选择自己的 Apple Developer Team。个人免费开发签名用于本机测试，需定期重新签名安装。如团队具有 App Groups 能力，可为 app 和小组件采用 `ShiguangWidget/AppGroup.entitlements` 中相同的组标识。

Android 和 iOS 采用一致的发布版本号。iOS 开发签名 IPA 保存在 `ios/build/releases/` 中用于已授权设备的本机测试，GitHub Release 发布 Android 签名 APK。

原 Android 与 iOS 共用的基础测试可运行 `npm test`，模拟器测试可在 Shiguang Shared scheme 使用 Xcode 的 Test 动作执行。如果需要向其他用户发布，使用 Apple Developer Program 和 TestFlight/App Store 流程。

示例摄影来自 Unsplash，离线地图数据来自 Natural Earth，路网来自 BRouter/OpenStreetMap，天气数据来自 [Open-Meteo](https://open-meteo.com/en/license)。
