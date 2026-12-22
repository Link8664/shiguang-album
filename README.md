<div align="center">
  <img src="public/touch-icon.png" width="104" height="104" alt="拾光相册图标" />
  <h1>拾光 · Shiguang Album</h1>
  <p><strong>把照片、时间、足迹、天气与诗词装进同一幅地图的跨平台本机相册</strong></p>
  <p>按地点与日期翻阅旧照 · 沿离线路网重走旅程 · 双指捏合展开当天相片墙 · 一键生成旅迹海报与视频</p>

  <p>
    <a href="https://github.com/Link8664/shiguang-album/releases/latest">
      <img src="https://img.shields.io/github/v/release/Link8664/shiguang-album?style=flat-square&color=c96442&label=Release" alt="Latest Release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-GPLv3-3b7a57?style=flat-square" alt="GPL-3.0 License" />
    </a>
    <img src="https://img.shields.io/badge/Android-10%2B-3ddc84?style=flat-square&logo=android&logoColor=white" alt="Android 10+" />
    <img src="https://img.shields.io/badge/iOS-16%2B-111111?style=flat-square&logo=apple&logoColor=white" alt="iOS 16+" />
    <img src="https://img.shields.io/badge/Web-React%2019%20%2B%20Vite-3178c6?style=flat-square&logo=react&logoColor=white" alt="Web" />
    <a href="https://github.com/Link8664/shiguang-album/actions/workflows/android-release.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/Link8664/shiguang-album/android-release.yml?style=flat-square&label=Android%20CI" alt="Android Release CI" />
    </a>
  </p>

  <p>
    <a href="https://github.com/Link8664/shiguang-album/releases/latest"><strong>立即下载 Android APK</strong></a> ·
    <a href="#-界面预览">界面预览</a> ·
    <a href="#-核心特性">核心特性</a> ·
    <a href="#-多底图引擎">多底图引擎</a> ·
    <a href="#-本地构建与开发">本地开发</a> ·
    <a href="#-开源协议">GPLv3 协议</a>
  </p>
</div>

---

## ✨ 界面预览

<div align="center">
<table>
  <tr>
    <th align="center">🗺️ 地图相册</th>
    <th align="center">🧭 轨迹回放</th>
    <th align="center">🎨 旅迹海报</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/readme/map-album.jpg" width="248" alt="拾光地图相册，展示热区、当天天气与按日分组照片"></td>
    <td align="center"><img src="docs/readme/route-playback.jpg" width="248" alt="拾光轨迹回放，沿道路动态绘制足迹与时间轴控制"></td>
    <td align="center"><img src="docs/readme/share-poster.jpg" width="248" alt="拾光海报编辑器，自定义路线、镜头与精选照片"></td>
  </tr>
  <tr>
    <td align="center">滑动照片，地图镜头同步跟随拍摄地点</td>
    <td align="center">沿离线路网重走旅程，拖动时间轴直达瞬间</td>
    <td align="center">自由裁切视角与隐私精度，导出高清图/GIF/视频</td>
  </tr>
</table>
<sub>* 截图使用项目内置示例照片与离线底图渲染。</sub>
</div>

---

## 🌟 核心特性

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🃏 随机回忆卡片墙 · 双指捏合 · 古诗词</h3>
      <ul>
        <li><strong>沉浸卡片首页</strong>：按地点与日期智能抽取回忆卡片，支持横滑切换、下拉刷新与一键直达当天足迹。</li>
        <li><strong>双指捏合照片墙</strong>：卡片页或大图预览双指捏合，平滑缩进当天完整相片墙，支持<strong>叠影双曝</strong>浏览。</li>
        <li><strong>15,663 首离线古诗词</strong>：含 11,731 首宋词，按季节、天气与城市智能配词，竖排衬线背景并支持离线读全文。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🗺️ 多底图引擎 · 离线路网回放</h3>
      <ul>
        <li><strong>多平台自由切换底图</strong>：内置离线轮廓底图，支持 <strong>谷歌地图、高德地图、Apple MapKit</strong>，标准/卫星样式一键切换。</li>
        <li><strong>内置 BRouter 离线步行/驾车算路</strong>：无需联网或消耗路径 API 配额，本机离线还原真实沿街轨迹，跨城自动平滑拉远转场。</li>
        <li><strong>全平台桌面小组件</strong>：Android 与 iOS 17+ 桌面足迹地图小组件，点击直达对应相册、时段或区域。</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🌧️ 镜头感天气特效 · 日出日落 · 历年今日</h3>
      <ul>
        <li><strong>摄影级天气动效</strong>：雨天模拟镜头折射水珠、重力滑落水痕与玻璃撞击水花；雪天焦外柔光、晴天光学光晕与多层体积雾。</li>
        <li><strong>时间与天气记忆</strong>：自动关联拍摄当日的逐小时天气、日出日落、传统节气/节日与系统日历生日，支持按天气多选筛选。</li>
        <li><strong>回忆维度</strong>：「历年今日」「地点相册」「欢愉时光」与年度足迹回顾，随时重温不同年份的同一天。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📳 旗舰级线性马达触感 · 本地隐私优先</h3>
      <ul>
        <li><strong>原生高精触感反馈</strong>：Android 适配小米 <strong>MiHaptic / RichTap 48kHz HD</strong> 频幅包络与 5ms 细粒度波形；iOS 接入 <strong>CoreHaptics（Taptic Engine）</strong>。</li>
        <li><strong>节奏与路径同步</strong>：卡片滑切、下拉/捏合阈值均有清脆回弹，轨迹移动随距离长短与动画时长实时变化触感。</li>
        <li><strong>本地优先与安全隔离</strong>：相册索引、缩略图、热力图、离线路网与导出均在本机完成；支持演示封面、马赛克与导出位置精度控制。</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🗺️ 多底图引擎

| 底图选项 | 支持平台 | 特点与适配说明 |
| :--- | :---: | :--- |
| **离线底图** | Android / iOS / Web | 内置 Natural Earth 轮廓与城市索引，零网络、零 Key、零配额限制。 |
| **谷歌地图** | Android / iOS | 独立隔离 WebView 渲染；**中国大陆道路自动 WGS-84 ↔ GCJ-02 纠偏**（排除港澳台及海外，卫星图纯 WGS-84）；支持 **6 项底图元素自定义**与内置贴合热力图；运行期配置个人 API Key。 |
| **高德地图** | Android / iOS | 原生 SDK 高帧率渲染，支持深浅色与卫星底图、标注密度控制与地点搜索。 |
| **苹果地图** | iOS | 系统原生 MapKit 渲染与 `MKLocalSearch`，免 Key 即开即用。 |

---

## ⚙️ 设置与定制能力

<details>
<summary>点击展开完整设置选项说明</summary>

| 场景 | 设置入口与可调项 |
| :--- | :--- |
| **启动体验与主题** | **设置 → 外观 / 启动首页 / 启动默认相册**：暖阳、远海、石墨三套深浅主题；支持以「地图相册」或「随机回忆卡片墙」启动；指定固定相册或记住上次浏览。 |
| **卡片墙与触感反馈** | **设置 / 回放选项**：自定义回忆地点范围、当天照片数、封面标注（地点/季节/天气）；独立开关「卡片与捏合触感反馈」与「轨迹移动触感反馈」。 |
| **底图与显示元素** | **设置 → 地图底图 / 地图样式**：切换底图源与标准/卫星样式；谷歌标准底图可单独控制城市地名、道路、商户 POI、公交地铁、公园绿地与柔和配色。 |
| **轨迹、镜头与图标** | **设置 / 回放选项 / 轨迹线样式**：切换照片连线或沿道路步行/驾车；调节镜头速度、自动取景、跨城缩放、气泡形状/大小、轨迹颜色/粗细/微光，回放图标支持位置点、Emoji、本机头像与 GIF。 |
| **地图文字与天气** | **设置 → 地图文字样式**：分别定制日期（公历/星期/农历、简繁体）、节日、天气、地名、日出日落的字号、位置、横竖排及天气特效浓度。 |
| **海报导出与隐私演示** | **隐私演示 / 分享编辑器**：「旅迹图册」「风物手账」「城市夜航」三套模板；支持演示封面、气泡马赛克、位置精度降级，导出图片 / GIF / 视频及回放同步录屏。 |
| **离线数据与缓存** | **设置 → 离线路网 / 缓存管理**：按地区下载或导入 BRouter `.rd5` 路网；随时查看、后台补全、暂停或清理位置索引、地址、历史天气与路线缓存。 |

</details>

---

## 📁 项目结构

<details>
<summary>点击展开三端单体仓库目录说明</summary>

```text
shiguang-album/
├── android/
│   ├── src/cn/shiguang/album/   # Android 原生 Java（AMap/Google 地图、MiHaptic 触感、天气、小组件、录屏导出）
│   ├── web/                     # Android & iOS 共用的移动端 React + TypeScript 界面源码
│   ├── assets/                  # google-map.html、古诗词库、字体等内置静态资源
│   └── build.sh                 # 无 Gradle 轻量原生 Android APK 构建脚本
├── ios/
│   ├── ShiguangShared/          # iOS 正式版 Swift 源码（WKWebView、MapKit/AMap/Google、CoreHaptics、镜头天气）
│   ├── ShiguangWidget/          # iOS 17+ WidgetKit 桌面小组件
│   ├── BRouter/                 # iOS 原生 BRouter 离线算路静态库构建脚本
│   ├── Shiguang.xcodeproj       # Xcode 工程（真机选 Shiguang，模拟器选 Shiguang Shared）
│   └── build-web.mjs            # 打包共享移动端界面与 google-map.html 至 MobileWeb
├── src/                         # 独立 Web 版与全平台共享核心库 + 单元测试（206 项）
├── scripts/                     # 环境初始化（setup-android-env.sh）与构建工具脚本
├── .github/workflows/           # GitHub Actions 自动测试、签名构建与 Release 发布流水线
└── LICENSE                      # GNU GPL v3.0 开源协议
```

</details>

---

## 🛠️ 本地构建与开发

### 1. 安装依赖与运行单元测试

```bash
npm ci
npm test                 # 运行 206 项核心算法与跨平台逻辑单元测试
```

### 2. 各平台构建入口

| 平台 | 运行要求 | 常用命令 / 文档 |
| :--- | :--- | :--- |
| **Android** | Linux / macOS + JDK 17 + Android SDK 36 | `bash scripts/setup-android-env.sh` 一键初始化环境<br>`npm run build:android-web` 构建前端，`npm run apk` / `npm run apk:debug` 构建 APK<br>详见 [Android 构建与签名说明](android/README.md) |
| **iOS** | macOS + Xcode + CocoaPods（iOS 16+） | `npm run build:ios-web` 构建共享界面，再按 [iOS 工程与构建说明](ios/README.md) 在 Xcode 中选择 `Shiguang` 或 `Shiguang Shared` 运行 |
| **Web** | Node.js 22+ | `npm run dev` 本地开发，`npm run build:web` 构建静态网页版 |

### 3. 安装正式版 Android APK

前往 [GitHub Releases](https://github.com/Link8664/shiguang-album/releases/latest) 下载最新的签名安装包 `Shiguang-<version>-signed.apk`（支持 **Android 10 及以上**，同签名版本可直接覆盖升级）。发布流程由 [GitHub Actions](.github/workflows/android-release.yml) 自动完成测试、签名打包与源码归档。

<details>
<summary>独立下载站部署（Cloudflare Worker）</summary>

完整发布构建 `npm run build` 会校验 `public/downloads/` 中已签名安装包的 SHA-256。站点部署需自行配置 `.openai/hosting.json`，`npm run deploy` 面向独立 Cloudflare Worker 账号。[查看构建脚本](scripts/build-worker.mjs)

</details>

---

## 🙏 数据来源与鸣谢

- **离线底图与城市数据**：[Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/)（公有领域） · [world-atlas](https://github.com/topojson/world-atlas)
- **在线地图服务**：[Google Maps Platform](https://developers.google.com/maps) · [高德地图开放平台](https://lbs.amap.com/) · [Apple MapKit](https://developer.apple.com/documentation/mapkit)
- **离线道路规划**：[BRouter v1.7.10](https://github.com/abrensch/brouter/tree/v1.7.10)（MIT） · [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- **历史天气数据**：[Open-Meteo](https://open-meteo.com/en/license)（CC BY 4.0）
- **示例摄影作品**：[Unsplash](https://unsplash.com/)

---

## 📄 开源协议

本项目基于 [**GNU General Public License v3.0 (GPL-3.0)**](LICENSE) 开源。你可以自由使用、学习、修改与分发本项目代码，若公开发布或分发修改后的衍生版本，需同样以 GPL-3.0 协议开源并保留原始版权声明。
