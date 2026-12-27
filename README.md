<div align="center">
  <img src="public/touch-icon.png" width="104" height="104" alt="拾光相册图标" />
  <h1>拾光 · Shiguang Album</h1>
  <p><strong>把照片、视频、时间、足迹、天气与诗词装进同一幅地图的跨平台本机相册</strong></p>
  <p>11 套「时光容器」拟物主题 · 11 款配套动态桌面图标 · 抖音式垂直推荐流 · 原生视频全链路 · 上滑碎纸整理 · 离线路网回放 · 跨版本 Web 热更新</p>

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
    <a href="#-11-套时光容器主题">时光容器主题</a> ·
    <a href="#-特色功能亮点">特色功能</a> ·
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

## 🎨 11 套「时光容器」主题与 11 款配套桌面图标

不止是简单的配色切换——每套主题均深度定制了**首页拟物交互舞台、专属切换转场动效、大图查看器装帧与台词/元素、轨迹回放视觉风格以及 1:1 配套 Android 动态自适应桌面图标**，全面支持 **跟随系统 / 浅色 / 深色** 模式与 **「随主题联动桌面图标」** 开关：

| 主题 | 标签 | 拟物交互、转场与专属特色 |
| :--- | :---: | :--- |
| **拾光原色** (`warm`) | 温润人文 | 象牙白与松墨绿的经典纸墨人文美学，柔和背景光晕与光学磨砂悬浮底栏；配套经典拾光图标。 |
| **液态玻璃** (`glass`) | 极简通透 | 纯净冷白与暗夜纯黑，Apple 风格高透折射液态玻璃胶囊、弹簧微动效与分组设置卡片；配套折射水晶玻璃图标。 |
| **朝花行迹** (`book`) | 套色·版画 | 致敬 1928 年陶元庆《朝花夕拾》套色木刻：书纸素白、暖橘落日、靛青山峦、朱砂小路与藏书票小组件；配套「朝花行迹」图标。 |
| **呐喊牌匾** (`plaque`) | 木刻·反白 | 致敬鲁迅《呐喊》《野草》装帧：高对比松烟墨黑底白字牌匾、上下粗黑木刻边条、双墨框硬朗零圆角与黑白墨拓谷歌底图；配套「呐喊牌匾」图标。 |
| **民国舆图** (`atlas`) | 测绘·经纬 | 古籍铜版测绘风：宣青经纬网格底纹、四角测绘准星、真实经纬度与比例尺条、罗盘圆章与民国彩印谷歌/离线舆图；配套「民国舆图」图标。 |
| **怀旧手账** (`vintage`) | 硫酸纸·邮戳 | 复古皮质书脊与城市邮戳；独创**半透硫酸纸遮罩**与**仿真书页卷角 3D 翻页动画**，全屏任意位置左右滑动翻阅；配套皮质火漆手账图标。 |
| **拍立得** (`polaroid`) | 快门吐片显影 | 复刻 SX-70 经典机身与彩虹色带，按下快门「吐片」并在镜头下缓缓曝光显影，大图配复古相纸白框；配套 SX-70 机身图标。 |
| **Game Boy** (`gameboy`) | 掌机·贪吃蛇 | 经典 DMG-01 灰绿点阵像素屏 + 可交互方向键/A·B 按键操控翻图；**轨迹回放变身复古像素贪吃蛇模式**，每经过一站蛇身加长一格；配套 DMG-01 掌机图标。 |
| **世界线仪** (`nixie`) | 辉光管·闪回 | 拟真发光 Nixie 辉光管变动率数字、CRT 扫描线质感、世界线跃迁闪回动效与专属台词氛围；配套辉光管图标。 |
| **回到未来** (`delorean`) | 88 MPH 火焰 | DMC-12 三排时间电路（目标/当前/上次）、通量电容器脉冲与 88 MPH 电弧火焰穿越转场；配套通量电容器图标。 |
| **传送门枪** (`portal`) | 虫洞漩涡 | 荧光传送液玻璃管、维度编号刻度与螺旋虫洞吞吐切换特效；配套绿色虫洞漩涡图标。 |

---

## 🌟 特色功能亮点

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📱 抖音式垂直推荐流 · 图组横滑</h3>
      <ul>
        <li><strong>沉浸竖屏刷图</strong>：首页右上角极简图标一键在「卡片」与「推荐流」之间切换，亦可在「设置 → 启动首页」设为冷启动直达推荐流。</li>
        <li><strong>同日 / 同城 / 同省图组</strong>：自动将同一天、同一城市、同一省份的照片与视频聚合成<strong>可左右滑动的图组</strong>，顶部支持按全部/同日/城市/省份筛选，底部配分段指示条与视频进度条。</li>
        <li><strong>窗口化流畅滚动</strong>：上下全屏强制吸附并仅挂载相邻屏，数千张相册也能保持 60fps 低内存与线性马达微震动。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🎬 本地视频全链路 · 地图与卡片直播</h3>
      <ul>
        <li><strong>原生视频索引与流式播放</strong>：Android 端接入 <code>MediaStore.Video</code> 扫描、封面帧解码、ISO 6709 视频定位解析及支持 <code>HTTP 206 Range</code> 断点拖拽的本地视频流。</li>
        <li><strong>全场景无缝呈现</strong>：<strong>推荐流</strong>自动循环播放配底部拖拽进度条与静音键；<strong>随机卡片</strong>与<strong>离线地图气泡</strong>静音预览播放；原生高德/谷歌地图气泡带视频角标，点击直达大图带声播放。</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🗑️ 上滑碎纸机清理 · Bento 整理统计</h3>
      <ul>
        <li><strong>直觉式上滑碎纸</strong>：在大图查看器中向上滑动不想保留的截屏、杂图或模糊照，触发<strong>碎裂动效 + 线性马达震动</strong>并收入待清理队列，同时立即从主页、地图与推荐流隐藏（支持随时撤销）。</li>
        <li><strong>批量回收站 &amp; 数据看板</strong>：支持一键批量移入系统回收站（30 天内可恢复）或仅移出推荐；内置随主题色自适应的 <strong>Bento 整理统计看板</strong>，记录累计/今日整理、已释放空间占比与每日趋势。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>⚡ 跨版本 Web OTA 热更新</h3>
      <ul>
        <li><strong>30 秒极速更新界面</strong>：纯 Web 界面与交互迭代通过 <code>ota-*</code> 通道发布，在 App「设置 → 应用更新与热更新」即可一键检查、下载并热重载，无需反复重装 APK。</li>
        <li><strong>跨版本兼容与安全回滚</strong>：内置 <code>ota-compat.json</code> 原生最低版本校验、启动看门狗自动回滚保护与自定义 GitHub 加速镜像配置。</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🃏 卡片墙 · 双指捏合 · 15,663 首古诗词</h3>
      <ul>
        <li><strong>双指捏合照片墙</strong>：卡片页或大图双指捏合平滑缩进当天完整相片墙，支持<strong>叠影双曝</strong>浏览与纯黑沉浸全屏。</li>
        <li><strong>15,663 首离线古诗词</strong>：含 11,731 首宋词，按季节、天气与城市智能配词，竖排衬线呈现并支持离线读全文；切换科幻/电影主题时切换对应场景语录与编号。</li>
        <li><strong>双独立桌面小组件</strong>：支持「地图足迹小组件」（路线回放/暂停 + 气泡点开直达大图）与独立「回忆卡片小组件」（随机抽取 + 古诗词排版）。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🌧️ 镜头感天气 · 二十四节气 · 5 语言</h3>
      <ul>
        <li><strong>摄影级天气动效</strong>：雨天模拟镜头折射水珠与滑落水痕，雪天焦外柔光、晴天光学光晕与多层体积雾；自动关联拍摄当日逐小时天气与日出日落。</li>
        <li><strong>节气、节日与历年今日</strong>：离线识别中外节日、法定假期与日历生日，简体/繁体中文专属支持<strong>二十四节气</strong>；支持「历年今日」「地点相册」「欢愉时光」与年度回顾。</li>
        <li><strong>5 语言 &amp; 旗舰线性马达</strong>：完整适配简中 / 繁中 / English / 日本語 / 한국어；Android 适配小米 <strong>MiHaptic / RichTap 48kHz HD</strong>，iOS 接入 <strong>CoreHaptics</strong>。</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🗺️ 多底图引擎

| 底图选项 | 支持平台 | 特点与适配说明 |
| :--- | :---: | :--- |
| **离线底图** | Android / iOS / Web | 内置 Natural Earth 轮廓与城市索引，零网络、零 Key、零配额限制；搭配 BRouter 离线路网可完全离线算路回放。 |
| **谷歌地图** | Android / iOS | 独立隔离 WebView 渲染；**中国大陆道路自动 WGS-84 ↔ GCJ-02 纠偏**（排除港澳台及海外，卫星图纯 WGS-84）；支持 **6 项底图元素自定义**与内置贴合热力图；运行期配置个人 API Key。 |
| **高德地图** | Android / iOS | 原生 SDK 高帧率渲染，支持深浅色与卫星底图、标注密度控制与地点搜索。 |
| **苹果地图** | iOS | 系统原生 MapKit 渲染与 `MKLocalSearch`，免 Key 即开即用。 |

---

## ⚙️ 分层设置与定制能力

设置页按 **外观与启动 / 卡片与触感 / 底图与轨迹 / 天气节日与隐私 / 数据小组件与热更新** 五大分组收拢，每项功能均配备克制的 `i` 信息提示按钮：

<details>
<summary>点击展开完整设置选项说明</summary>

| 分组 | 设置入口与可调项 |
| :--- | :--- |
| **外观、语言与启动** | **8 套时光容器主题**横向滑动预览与转场；**深浅色模式**（跟随系统/浅色/深色）；**5 种界面语言**实时切换；**启动首页**（地图相册 / 随机照片 / 推荐流）；指定启动默认相册、启动动画与沉浸全屏。 |
| **卡片墙与触感反馈** | 自定义回忆地点范围、当天照片数、封面标注（地点/季节/天气）；独立开关「卡片与捏合触感反馈」与「轨迹移动触感反馈」。 |
| **底图与轨迹回放** | 切换离线/高德/谷歌底图与标准/暗夜/卫星样式；谷歌底图 6 项元素精简；离线路网（BRouter `.rd5`）批量下载与导入；路线方式（直线/沿道路驾车或步行）、镜头速度、气泡样式、轨迹线样式与回放图标（位置点/Emoji/头像/GIF）。 |
| **天气、节日与隐私** | 历史天气与后台缓存、地图天气样式与特效浓度；节日标记与节假日自定义（含简繁体二十四节气）、系统日历生日；隐私演示封面、马赛克与导出位置精度控制。 |
| **整理统计、小组件与热更新** | **照片整理与清理统计**（待清理队列 + Bento 统计看板）；一键添加桌面小组件；**新手引导与准备清单**；缓存管理与后台补全诊断；**应用更新与热更新**（Web OTA 在线拉取、回滚与镜像配置）。 |

</details>

---

## 📁 项目结构

<details>
<summary>点击展开三端单体仓库目录说明</summary>

```text
shiguang-album/
├── android/
│   ├── src/cn/shiguang/album/   # Android 原生 Java（AMap/Google 地图、视频 Range 流、MiHaptic 触感、天气、小组件、Web OTA、录屏导出）
│   ├── web/                     # Android & iOS 共用的移动端 React + TypeScript 界面源码（8 套主题、推荐流、大图播放器、整理统计）
│   ├── assets/                  # google-map.html、古诗词库、字体等内置静态资源
│   ├── ota-compat.json          # Web OTA 跨版本原生兼容性声明
│   └── build.sh                 # 无 Gradle 轻量原生 Android APK 构建脚本
├── ios/
│   ├── ShiguangShared/          # iOS 正式版 Swift 源码（WKWebView、MapKit/AMap/Google、CoreHaptics、镜头天气）
│   ├── ShiguangWidget/          # iOS 17+ WidgetKit 桌面小组件
│   ├── BRouter/                 # iOS 原生 BRouter 离线算路静态库构建脚本
│   ├── Shiguang.xcodeproj       # Xcode 工程（真机选 Shiguang，模拟器选 Shiguang Shared）
│   └── build-web.mjs            # 打包共享移动端界面与 google-map.html 至 MobileWeb
├── src/                         # 独立 Web 版与全平台共享核心库 + 单元测试（211 项）
├── scripts/                     # 环境初始化（setup-android-env.sh）、Web OTA 打包与构建工具脚本
├── .github/workflows/           # GitHub Actions 完整 APK 签名发布（android-release.yml）与快速 Web OTA 热更新（web-ota-release.yml）
└── LICENSE                      # GNU GPL v3.0 开源协议
```

</details>

---

## 🛠️ 本地构建与开发

### 1. 安装依赖与运行单元测试

```bash
npm ci
npm test                 # 运行 211 项核心算法与跨平台逻辑单元测试
```

### 2. 各平台构建入口

| 平台 | 运行要求 | 常用命令 / 文档 |
| :--- | :--- | :--- |
| **Android** | Linux / macOS + JDK 17 + Android SDK 36 | `bash scripts/setup-android-env.sh` 一键初始化环境<br>`npm run build:android-web` 构建前端，`npm run ota:pack` 打包 Web OTA<br>`npm run apk` / `npm run apk:debug` 构建 APK，详见 [Android 构建与签名说明](android/README.md) |
| **iOS** | macOS + Xcode + CocoaPods（iOS 16+） | `npm run build:ios-web` 构建共享界面，再按 [iOS 工程与构建说明](ios/README.md) 在 Xcode 中选择 `Shiguang` 或 `Shiguang Shared` 运行 |
| **Web** | Node.js 22+ | `npm run dev` 本地开发，`npm run build:web` 构建静态网页版 |

### 3. 安装正式版 Android APK 与热更新

前往 [GitHub Releases](https://github.com/Link8664/shiguang-album/releases/latest) 下载最新的签名安装包 `Shiguang-<version>-signed.apk`（支持 **Android 10 及以上**，同签名版本可直接覆盖升级）。安装 `v1.0.65` 及以上版本后，日常纯前端界面与功能更新可直接在 App 内「设置 → 应用更新与热更新」一键获取，无需重新下载安装包。发布流程由 [Android Release](.github/workflows/android-release.yml) 与 [Web OTA Hot Update](.github/workflows/web-ota-release.yml) 两条 GitHub Actions 流水线自动完成。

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
