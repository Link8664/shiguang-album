<h1 align="center">拾光 · 地图相册</h1>

<p align="center">按拍摄日期和地点找照片，沿地图回放行程，再把喜欢的一段做成海报或视频。</p>

<p align="center">
  <a href="https://github.com/Link8664/shiguang-android/releases/latest"><strong>下载 Android</strong></a> ·
  <a href="#为什么做拾光">项目缘起</a> ·
  <a href="#设计思路">设计思路</a> ·
  <a href="#功能说明">功能说明</a> ·
  <a href="#安装与开发">安装与开发</a>
</p>

<table>
  <tr>
    <th>地图相册</th>
    <th>轨迹回放</th>
    <th>制作海报</th>
  </tr>
  <tr>
    <td><img src="docs/readme/map-album.jpg" width="248" alt="拾光地图相册，地图左上显示拍摄当天的天气和节日，下方照片按天分组"></td>
    <td><img src="docs/readme/route-playback.jpg" width="248" alt="拾光轨迹回放，地图显示照片足迹，底部保留时间轴和播放控制"></td>
    <td><img src="docs/readme/share-poster.jpg" width="248" alt="拾光海报编辑器，画面包含旅程日期、地图路线和精选照片"></td>
  </tr>
  <tr>
    <td>滑动照片，地图跟随拍摄地点。</td>
    <td>拖动时间轴，跳到想看的那一程。</td>
    <td>选定画面和镜头，再保存或分享。</td>
  </tr>
</table>

*截图使用项目内置的示例照片和演示拍摄数据，地图为离线模式。*

## 为什么做拾光

想找一次旅行里的照片，有时只记得在哪条街拍过，有时只记得是某个节日。照片的拍摄日期和位置刚好提供了两种查找方式。拾光想把它们放在同一个界面里，让人可以从某一天或某个地方找回照片，再沿拍摄顺序重看当时走过的地点。

这个做法也适合日常积累的照片。翻到去年同一天、找回在某座城市拍的几张图、整理一段散步或旅行，都可以从自己的相册开始。

## 设计思路

- **让地图和照片列表互相定位。** 照片按天分组，翻到有位置的照片时，地图跟随地点并保留缩放。也可以反过来拖动地图或点热区，让相册显示那个范围内的照片。
- **先把浏览和回放做在本机。** 照片读取、缩略图、位置索引、热力图和分享导出在设备上处理。内置底图可离线浏览。想看街道细节时，可以配置高德。开启历史天气后，应用按拍摄地当地日期和约 0.1° 位置网格查询天气，再将结果缓存到本机。
- **把上下文放在照片旁边。** 浏览和回放时，天气和节日跟随当前照片。天气可以用低透明度大字或磨砂卡片显示，浓度、显示和动效各自可调。重要的节日还是可以在时间轴上直接跳转。
- **分享前能看到成片。** 海报可以选照片、地图视角和版式，也能隐藏精确位置或城市名。视频可以一边生成一边预览，发现镜头不合适就取消回去调整。

## 功能说明

| 场景 | 可以做什么 |
| --- | --- |
| 找照片 | 切换设备相册，按天浏览，拖侧边滑块或用日历跳日期。地图热力图、范围筛选和地名搜索也可以用来定位照片。 |
| 回看某一段 | 打开「历年今日」、城市和省份地点相册、欢愉时光或年度回顾，由时间或地点重新整理同一批照片。 |
| 播放足迹 | 按拍摄顺序回放位置，可调倍速、进度、地图全屏、气泡和回放图标。可用照片连线，也可导入 BRouter 离线路网计算驾车或步行路线。道路结果在本机缓存。 |
| 记住当天 | 可选节假日、读取经授权的本地日历生日，并查看照片拍摄时的天气。查看地址和删除原图都有单独的系统授权或确认。 |
| 分享一程 | 有旅迹图册、风物手账和城市夜航三套海报。可导出 PNG、GIF，或设备编码器支持的 MP4、WebM，再保存到相册或通过系统分享。 |
| 放到桌面 | Android 小组件可单独配置时间、相册、区域、地图视角以及热力或足迹模式。点小组件可进入对应范围。 |

沿道路模式依据现有路网连接拍摄点，路段是路线推算。

## 安装与开发

Android 版适用于 **Android 10 及以上**。安装包和源码 ZIP 随版本发布，沿用同签名的旧版可以直接覆盖升级。私有仓库的下载链接需要登录有访问权限的 GitHub 账号。[打开最新发布](https://github.com/Link8664/shiguang-android/releases/latest)

| 工程 | 开发入口 |
| --- | --- |
| Android | [构建环境、地图 Key 和签名说明](android/README.md) |
| Web | `npm run dev` 启动本地开发，`npm run build:web` 构建网页版。 |
| iOS | [iOS 工程与构建说明](ios/README.md) |

```sh
npm ci
npm test
npm run build:android-web
```

Android SDK、高德 SDK、BRouter 编译库、路网数据、地图 Key 和签名库按构建说明在本机准备。

<details>
<summary>独立下载站构建</summary>

完整发布构建 `npm run build` 会校验 `public/downloads/` 中已签名安装包的 SHA-256，预期值见 [构建脚本](scripts/build-worker.mjs)。站点部署需要自己的 `.openai/hosting.json`，`npm run deploy` 面向独立 Cloudflare Worker 账号，运行时密钥在部署环境配置。

</details>

## 数据与服务

- 离线底图使用 [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 的公有领域数据。世界轮廓由 [world-atlas](https://github.com/topojson/world-atlas) 提供，海报水系和离线城市索引也来自 Natural Earth。
- 可选的街道地图和地标搜索使用 [高德地图开放平台](https://lbs.amap.com/)。
- 道路计算使用 [BRouter v1.7.10](https://github.com/abrensch/brouter/tree/v1.7.10)（MIT 许可），路网数据来自 [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)。
- 历史天气由 [Open-Meteo](https://open-meteo.com/en/license) 提供（CC BY 4.0）。
- 示例照片来自 [Unsplash](https://unsplash.com/)。
