# 拾光 iOS 原生工程

Bundle ID 为 `cn.shiguang.album`，最低版本 iOS 16。工程用 PhotoKit 获取授权相册并按需请求缩略图。地图默认为内置矢量底图，示例相册也随包提供。iCloud 中尚未下载到手机的照片，可能无法生成本地预览。

应用「设置」中可保存、更换或清除高德 iOS Key。接受高德 SDK 授权并开启在线地图后，客户端直接获取高德底图。个人工程可在 `Shiguang/Resources/ios-map-key.txt` 提供默认 Key。该文件仅供本机构建，含配置的源码压缩包也请仅私下使用。

## 构建与签名

使用装有完整 Xcode 和 CocoaPods 的 Mac，在此目录运行 `pod install`，然后打开 `Shiguang.xcworkspace`。在 Xcode 的 Signing & Capabilities 选择自己的 Apple Developer Team。实际签名的 Bundle ID 必须与高德 iOS Key 一致。

给朋友试用时，从 Xcode 归档并上传 App Store Connect，再通过 TestFlight 邀请。Apple Developer Program 通常为每年 99 美元或当地等值价格，外部测试首个构建需要 Apple 审核。同一个产品还提供可直接打开的 Safari 网页体验。

示例摄影来自 Unsplash，底图数据来自 Natural Earth。
