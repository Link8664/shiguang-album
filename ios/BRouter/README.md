# iOS 离线路由构建

iOS 使用 Android 同版 BRouter 1.7.10、版本 11 的 `.rd5` 路网及相同驾车、步行配置。J2ObjC 3.1 将纯 Java 路由核心编译成 iPhone 和本机模拟器的静态库，计算过程无需联网。

首次构建准备 JDK 21 与 Maven，运行 `bash ios/BRouter/build.sh`。脚本从官方仓库获取固定版本源码，进行 SHA-256 校验，并生成 `ios/build/brouter-native` 下的静态库。之后的构建复用本地生成产物。源码压缩包和产物不提交到 Git。

构建脚本还可以接受 app 资源目录作为第一个参数，将 Android 共用的 `BRouterProfiles` 与第三方许可证复制进 app。Xcode 需要通过 `SWIFT_INCLUDE_PATHS` 引入 `ios/BRouter`，通过 `LIBRARY_SEARCH_PATHS` 使用 `ios/build/brouter-native/$(PLATFORM_NAME)`，并链接 BRouter、J2ObjC 运行库及其系统依赖。

依赖来源：[BRouter](https://github.com/abrensch/brouter)、[J2ObjC](https://github.com/google/j2objc)。
