import { useEffect, useState } from 'react';
import type { ColorSchemeMode, Skin } from './skin';

export type ResolvedLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja' | 'ko';
export type LocalePreference = 'auto' | ResolvedLocale;

export const LOCALE_STORAGE_KEY = 'shiguang-locale-v1';
const LOCALE_EVENT = 'shiguang-locale-change';

export function detectSystemLocale(raw?: string): ResolvedLocale {
  const lang = (raw ?? (typeof navigator !== 'undefined' ? navigator.language : 'zh-CN') ?? 'zh-CN').toLowerCase();
  if (lang.startsWith('zh')) {
    if (lang.includes('tw') || lang.includes('hk') || lang.includes('mo') || lang.includes('hant')) return 'zh-TW';
    return 'zh-CN';
  }
  if (lang.startsWith('ja')) return 'ja';
  if (lang.startsWith('ko')) return 'ko';
  if (lang.startsWith('en')) return 'en';
  return 'en';
}

export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === 'auto' || value === 'zh-CN' || value === 'zh-TW' || value === 'en' || value === 'ja' || value === 'ko';
}

export function readLocalePreference(): LocalePreference {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocalePreference(raw) ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export function resolveLocale(pref: LocalePreference): ResolvedLocale {
  return pref === 'auto' ? detectSystemLocale() : pref;
}

export function saveLocalePreference(pref: LocalePreference): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, pref);
  } catch { /* ignore */ }
  const resolved = resolveLocale(pref);
  if (typeof document !== 'undefined') document.documentElement.lang = resolved;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCALE_EVENT, { detail: pref }));
  }
}

export function useLocale(): {
  preference: LocalePreference;
  locale: ResolvedLocale;
  setPreference: (pref: LocalePreference) => void;
  t: (key: I18nKey) => string;
} {
  const [preference, setPrefState] = useState<LocalePreference>(readLocalePreference);
  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<LocalePreference>).detail;
      if (isLocalePreference(detail)) setPrefState(detail);
    };
    window.addEventListener(LOCALE_EVENT, onChange);
    return () => window.removeEventListener(LOCALE_EVENT, onChange);
  }, []);
  const locale = resolveLocale(preference);
  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  }, [locale]);
  const setPreference = (next: LocalePreference) => {
    setPrefState(next);
    saveLocalePreference(next);
  };
  return {
    preference,
    locale,
    setPreference,
    t: (key: I18nKey) => translate(locale, key),
  };
}

export function localeOptions(locale: ResolvedLocale): { value: LocalePreference; label: string }[] {
  return [
    { value: 'auto', label: translate(locale, 'lang.auto') },
    { value: 'zh-CN', label: '简体中文' },
    { value: 'zh-TW', label: '繁體中文' },
    { value: 'en', label: 'English' },
    { value: 'ja', label: '日本語' },
    { value: 'ko', label: '한국어' },
  ];
}

const ZH_CN = {
  'settings.title': '设置',
  'settings.back': '返回',
  'settings.info.open': '查看说明',
  'settings.info.close': '收起说明',
  'settings.group.appearance': '外观、主题与语言',
  'settings.group.appearance.desc': '配色皮肤、深浅色随系统、界面语言与启动方式',
  'settings.group.map': '地图与底图',
  'settings.group.map.desc': '底图引擎、显示风格、谷歌元素与离线路网',
  'settings.group.cards': '回忆卡片与触感',
  'settings.group.cards.desc': '随机卡片筛选规则、封面标注与线性马达反馈',
  'settings.group.playback': '轨迹、天气与画面',
  'settings.group.playback.desc': '回放路线、镜头动画、气泡图标、节日与历史天气',
  'settings.group.system': '隐私、数据与小组件',
  'settings.group.system.desc': '隐私演示、离线缓存、桌面小组件、引导与权限',

  'skin.title': '主题皮肤',
  'skin.warm': '暖阳',
  'skin.ocean': '远海',
  'skin.graphite': '石墨',
  'skin.vintage': '怀旧相册',
  'skin.gameboy': 'Game Boy',
  'skin.sakura': '樱笺',
  'scheme.title': '深浅色模式',
  'scheme.system': '跟随系统',
  'scheme.light': '浅色',
  'scheme.dark': '深色',
  'lang.title': '显示语言',
  'lang.auto': '跟随系统',

  'setting.startupHome': '启动首页',
  'setting.startupHome.map': '地图相册',
  'setting.startupHome.photos': '随机照片',
  'setting.defaultAlbum': '启动默认相册',
  'setting.defaultAlbum.last': '记住上次打开的相册',
  'setting.startupAnim': '启动动画',
  'setting.randomLocation': '回忆地点',
  'setting.randomCount': '当天照片数',
  'setting.coverMarks': '封面标注',
  'setting.hapticCards': '卡片与捏合触感反馈',
  'setting.hapticTrail': '轨迹移动触感反馈',
  'setting.mapProvider': '地图底图',
  'setting.mapStyle': '地图样式',
  'setting.googleElements': '底图显示元素',
  'setting.roadNetwork': '离线路网（批量管理）',
  'setting.estimatedLocations': '显示相近照片的推测位置',
  'setting.routeMode': '回放路线方式',
  'setting.roadFollowing': '沿道路移动并跟随视角',
  'setting.roadMoveLimit': '路线移动最长时间',
  'setting.adaptiveCamera': '按照片分布自动取景',
  'setting.cameraMotion': '跨地点缩放转场',
  'setting.cameraSpeed': '镜头速度',
  'setting.trailIcon': '更换回放图标',
  'setting.trailStyle': '轨迹线样式',
  'setting.trailPhoto': '回放照片气泡',
  'setting.recordPlayback': '回放时同步生成视频',
  'setting.mapText': '地图文字样式',
  'setting.festivals': '节日标记',
  'setting.festivalPicker': '选择节假日',
  'setting.birthday': '系统日历生日',
  'setting.weatherCache': '历史天气与后台缓存',
  'setting.mapWeather': '地图天气',
  'setting.weatherEffects': '天气动态效果',
  'setting.privacy': '隐私演示',
  'setting.privacyCover': '演示封面',
  'setting.cache': '缓存管理',
  'setting.photoTidy': '照片整理与清理统计',
  'setting.widgetPin': '添加桌面小组件',
  'setting.guide': '新手引导与准备清单',
  'setting.photoPerm': '照片访问权限',
  'setting.addressConsent': '地址查询授权',
  'setting.weatherSource': '天气数据许可',

  'tip.skin': '切换全局配色风格，含暖阳、远海、石墨、怀旧相册、经典 Game Boy 掌机与樱笺皮肤。',
  'tip.scheme': '选择「跟随系统」会自动同步手机浅色/深色模式，也可手动固定为浅色或深色。',
  'tip.lang': '支持简体中文、繁體中文、English、日本語与 한국어，切换后立即生效。',
  'tip.startupHome': '选择打开应用时首先进入「随机照片」卡片墙，还是直接进入「地图相册」。',
  'tip.defaultAlbum': '可固定启动时默认打开某个相册，或自动记住上次浏览的相册。',
  'tip.startupAnim': '控制冷启动时是否展示简短的拾光品牌过渡画面。',
  'tip.mapProvider': '在离线地图、高德地图和谷歌地图之间切换；离线模式不消耗任何网络与 API 配额。',
  'tip.mapStyle': '调整在线底图的视觉主题（标准、暗夜或卫星影像）。',
  'tip.googleElements': '精简谷歌地图上的商户、道路、水系或建筑标注，让照片点位更醒目。',
  'tip.roadNetwork': '下载开源离线路网数据包，即可在无网环境下按真实公路/步行道生成轨迹，无需在线路径 API。',
  'tip.estimatedLocations': '当相邻时间拍摄的照片缺少 GPS 时，参考同行程已定位照片推测其大概位置。',
  'tip.randomLocation': '限定随机回忆卡片仅抽取含拍摄地点的照片，或包含全部照片。',
  'tip.randomCount': '设置抽到回忆照片时，是否优先挑选当天拍摄照片较多的精彩一天。',
  'tip.coverMarks': '决定卡片墙顶部与封面是否显示拍摄地点、季节与历史天气标签。',
  'tip.hapticCards': '捏合换一批、滑动切换与查看照片上滑碎纸清理时触发细腻线性马达震动反馈。',
  'tip.hapticTrail': '轨迹回放移动时，根据路段距离长短输出对应节奏的触感反馈。',
  'tip.routeMode': '选择照片间以直线连接，或利用离线路网沿驾车/步行道路贴合绘制轨迹。',
  'tip.roadFollowing': '回放时让地图镜头平滑跟随轨迹沿真实道路前进，而非生硬跳点。',
  'tip.cameraMotion': '当相邻照片跨越较远城市时，自动拉远再聚焦到下一站，呈现航线转场感。',
  'tip.trailPhoto': '轨迹播放到每一站时，在地图点位旁弹出当前拍摄的照片气泡。',
  'tip.recordPlayback': '播放轨迹的同时录制画面，结束后可直接保存或分享轨迹回放视频。',
  'tip.festivals': '本地离线识别中外常见节假日与农历节日，并在时间轴与地图上标记。',
  'tip.birthday': '需授权读取系统日历，仅在本机匹配拍摄当天对应的亲友生日提醒。',
  'tip.weatherCache': '按拍摄日期和坐标查询历史天气并缓存到本机，供地图、卡片与离线回放展示。',
  'tip.weatherEffects': '在雨雪、晴朗或大风天照片上渲染镜头水滴溅射、飘雪与光影氛围特效。',
  'tip.privacy': '开启后用精选封面遮挡真实人像与私密照片，方便截屏展示或借给他人体验。',
  'tip.cache': '查看照片坐标索引、历史天气、地名与离线路网的本地缓存占用与后台补全进度。',
  'tip.photoTidy': '在照片大图预览中向上滑动即可碎纸移入待清理队列；在此可一键批量移入回收站并查看整理统计。',
  'tip.widgetPin': '向手机桌面添加「地图足迹」或「拾光回忆卡片」独立小组件，支持实时预览与一键换图。',
  'tip.guide': '重新打开新设备准备清单，快速检查权限、索引进度、离线路网与天气补全状态。',
} as const;

export type I18nKey = keyof typeof ZH_CN;
type Dict = Record<I18nKey, string>;

const ZH_TW: Dict = {
  'settings.title': '設定',
  'settings.back': '返回',
  'settings.info.open': '查看說明',
  'settings.info.close': '收起說明',
  'settings.group.appearance': '外觀、主題與語言',
  'settings.group.appearance.desc': '配色主題、深淺色跟隨系統、介面語言與啟動方式',
  'settings.group.map': '地圖與底圖',
  'settings.group.map.desc': '底圖引擎、顯示風格、Google 元素與離線路網',
  'settings.group.cards': '回憶卡片與觸感',
  'settings.group.cards.desc': '隨機卡片篩選規則、封面標註與線性馬達回饋',
  'settings.group.playback': '軌跡、天氣與畫面',
  'settings.group.playback.desc': '回放路線、鏡頭動畫、氣泡圖示、節日與歷史天氣',
  'settings.group.system': '隱私、資料與小工具',
  'settings.group.system.desc': '隱私展示、離線快取、桌面小工具、引導與權限',

  'skin.title': '主題皮膚',
  'skin.warm': '暖陽',
  'skin.ocean': '遠海',
  'skin.graphite': '石墨',
  'skin.vintage': '懷舊相簿',
  'skin.gameboy': 'Game Boy',
  'skin.sakura': '櫻箋',
  'scheme.title': '深淺色模式',
  'scheme.system': '跟隨系統',
  'scheme.light': '淺色',
  'scheme.dark': '深色',
  'lang.title': '顯示語言',
  'lang.auto': '跟隨系統',

  'setting.startupHome': '啟動首頁',
  'setting.startupHome.map': '地圖相簿',
  'setting.startupHome.photos': '隨機照片',
  'setting.defaultAlbum': '啟動預設相簿',
  'setting.defaultAlbum.last': '記住上次開啟的相簿',
  'setting.startupAnim': '啟動動畫',
  'setting.randomLocation': '回憶地點',
  'setting.randomCount': '當天照片數',
  'setting.coverMarks': '封面標註',
  'setting.hapticCards': '卡片與捏合觸感回饋',
  'setting.hapticTrail': '軌跡移動觸感回饋',
  'setting.mapProvider': '地圖底圖',
  'setting.mapStyle': '地圖樣式',
  'setting.googleElements': '底圖顯示元素',
  'setting.roadNetwork': '離線路網（批次管理）',
  'setting.estimatedLocations': '顯示相近照片的推測位置',
  'setting.routeMode': '回放路線方式',
  'setting.roadFollowing': '沿道路移動並跟隨視角',
  'setting.roadMoveLimit': '路線移動最長時間',
  'setting.adaptiveCamera': '依照片分布自動取景',
  'setting.cameraMotion': '跨地點縮放轉場',
  'setting.cameraSpeed': '鏡頭速度',
  'setting.trailIcon': '更換回放圖示',
  'setting.trailStyle': '軌跡線樣式',
  'setting.trailPhoto': '回放照片氣泡',
  'setting.recordPlayback': '回放時同步錄製影片',
  'setting.mapText': '地圖文字樣式',
  'setting.festivals': '節日標記',
  'setting.festivalPicker': '選擇節假日',
  'setting.birthday': '系統行事曆生日',
  'setting.weatherCache': '歷史天氣與背景快取',
  'setting.mapWeather': '地圖天氣',
  'setting.weatherEffects': '天氣動態效果',
  'setting.privacy': '隱私展示',
  'setting.privacyCover': '展示封面',
  'setting.cache': '快取管理',
  'setting.photoTidy': '照片整理與清理統計',
  'setting.widgetPin': '新增桌面小工具',
  'setting.guide': '新手引導與準備清單',
  'setting.photoPerm': '照片存取權限',
  'setting.addressConsent': '地址查詢授權',
  'setting.weatherSource': '天氣資料授權',

  'tip.skin': '切換全域配色風格，包含暖陽、遠海、石墨、懷舊相簿、經典 Game Boy 與櫻箋皮膚。',
  'tip.scheme': '選擇「跟隨系統」會自動同步手機淺色／深色模式，也可手動固定為淺色或深色。',
  'tip.lang': '支援簡體中文、繁體中文、English、日本語與 한국어，切換後立即生效。',
  'tip.startupHome': '選擇開啟應用時先進入「隨機照片」卡片牆，或直接進入「地圖相簿」。',
  'tip.defaultAlbum': '可固定啟動時預設開啟的相簿，或自動記住上次瀏覽的相簿。',
  'tip.startupAnim': '控制冷啟動時是否顯示簡短的拾光品牌過場畫面。',
  'tip.mapProvider': '在離線地圖、高德地圖與 Google 地圖間切換；離線模式不消耗網路與 API 配額。',
  'tip.mapStyle': '調整線上底圖的視覺樣式（標準、夜間或衛星影像）。',
  'tip.googleElements': '精簡 Google 地圖上的商家、道路、水系或建築標註，讓照片位置更醒目。',
  'tip.roadNetwork': '下載開源離線路網資料包，離線也能沿真實公路或步行道繪製軌跡。',
  'tip.estimatedLocations': '當相近時間拍攝的照片缺少 GPS 時，參考同行程已定位照片推測位置。',
  'tip.randomLocation': '限定隨機回憶卡片僅抽取含定位的照片，或包含全部照片。',
  'tip.randomCount': '設定抽選回憶卡片時，是否優先挑選當天照片較多的精彩一日。',
  'tip.coverMarks': '決定卡片牆頂部與封面是否顯示拍攝地點、季節與歷史天氣。',
  'tip.hapticCards': '捏合換一批、滑動翻牌與檢視照片上滑碎紙整理時觸發細膩觸覺回饋。',
  'tip.hapticTrail': '軌跡回放移動時，依據路段長短輸出對應節奏的震動回饋。',
  'tip.routeMode': '選擇照片間以直線相連，或利用離線路網沿駕車／步行道路繪製軌跡。',
  'tip.roadFollowing': '回放時讓鏡頭平滑沿真實道路推進，避免生硬跳點。',
  'tip.cameraMotion': '相鄰照片跨城市時自動拉遠並重新聚焦，呈現航線轉場效果。',
  'tip.trailPhoto': '軌跡播到每一站時，在點位旁彈出當時拍攝的照片氣泡。',
  'tip.recordPlayback': '播放軌跡同時錄製畫面，結束後可直接儲存或分享影片。',
  'tip.festivals': '本機離線辨識節假日與農曆節日，並於時間軸與地圖標記。',
  'tip.birthday': '需授權讀取系統行事曆，僅在本機比對拍攝當日的親友生日。',
  'tip.weatherCache': '依拍攝日期與座標查詢歷史天氣並快取在本機，供離線瀏覽與回放。',
  'tip.weatherEffects': '為雨雪、晴天或大風照片疊加鏡頭水珠濺射與氛圍動態效果。',
  'tip.privacy': '開啟後以精選封面遮擋真實照片，方便截圖展示或借給他人體驗。',
  'tip.cache': '檢視座標索引、歷史天氣、地名與離線路網的快取佔用與背景補全進度。',
  'tip.photoTidy': '在大圖檢視照片時向上滑動即可碎紙移入待清理佇列，於此可批次移至回收站與檢視整理統計。',
  'tip.widgetPin': '於手機桌面新增「地圖足跡」或「拾光回憶卡片」獨立小工具。',
  'tip.guide': '重新開啟新裝置準備清單，快速檢查權限、索引、離線路網與天氣補全。',
};

const EN: Dict = {
  'settings.title': 'Settings',
  'settings.back': 'Back',
  'settings.info.open': 'Show info',
  'settings.info.close': 'Hide info',
  'settings.group.appearance': 'Appearance & Language',
  'settings.group.appearance.desc': 'Themes, system dark mode, language & startup screen',
  'settings.group.map': 'Map & Basemap',
  'settings.group.map.desc': 'Map provider, visual style, Google layers & offline roads',
  'settings.group.cards': 'Memory Cards & Haptics',
  'settings.group.cards.desc': 'Card selection rules, cover badges & tactile feedback',
  'settings.group.playback': 'Trail, Weather & Visuals',
  'settings.group.playback.desc': 'Routing, camera motion, photo bubbles, holidays & weather',
  'settings.group.system': 'Privacy, Data & Widgets',
  'settings.group.system.desc': 'Privacy demo, local cache, widgets, setup guide & permissions',

  'skin.title': 'Theme Skin',
  'skin.warm': 'Warm Sun',
  'skin.ocean': 'Ocean',
  'skin.graphite': 'Graphite',
  'skin.vintage': 'Vintage Album',
  'skin.gameboy': 'Game Boy',
  'skin.sakura': 'Sakura',
  'scheme.title': 'Color Mode',
  'scheme.system': 'System',
  'scheme.light': 'Light',
  'scheme.dark': 'Dark',
  'lang.title': 'Language',
  'lang.auto': 'Follow System',

  'setting.startupHome': 'Startup Home',
  'setting.startupHome.map': 'Map Album',
  'setting.startupHome.photos': 'Memory Cards',
  'setting.defaultAlbum': 'Default Album',
  'setting.defaultAlbum.last': 'Remember last opened album',
  'setting.startupAnim': 'Startup Animation',
  'setting.randomLocation': 'Memory Locations',
  'setting.randomCount': 'Photos Per Day',
  'setting.coverMarks': 'Cover Badges',
  'setting.hapticCards': 'Card & Pinch Haptics',
  'setting.hapticTrail': 'Trail Movement Haptics',
  'setting.mapProvider': 'Map Provider',
  'setting.mapStyle': 'Map Style',
  'setting.googleElements': 'Google Map Elements',
  'setting.roadNetwork': 'Offline Road Network',
  'setting.estimatedLocations': 'Estimate Nearby Photo Locations',
  'setting.routeMode': 'Playback Route Mode',
  'setting.roadFollowing': 'Follow Roads Smoothly',
  'setting.roadMoveLimit': 'Max Road Segment Duration',
  'setting.adaptiveCamera': 'Auto-Frame Photo Density',
  'setting.cameraMotion': 'Zoom Transition Across Cities',
  'setting.cameraSpeed': 'Camera Speed',
  'setting.trailIcon': 'Playback Marker Icon',
  'setting.trailStyle': 'Trail Line Style',
  'setting.trailPhoto': 'Playback Photo Bubbles',
  'setting.recordPlayback': 'Record Video During Playback',
  'setting.mapText': 'Map Label Style',
  'setting.festivals': 'Holiday Badges',
  'setting.festivalPicker': 'Select Holidays',
  'setting.birthday': 'Calendar Birthdays',
  'setting.weatherCache': 'Historical Weather & Cache',
  'setting.mapWeather': 'Show Weather on Map',
  'setting.weatherEffects': 'Dynamic Weather Effects',
  'setting.privacy': 'Privacy Demo Mode',
  'setting.privacyCover': 'Demo Cover Artwork',
  'setting.cache': 'Cache & Indexing',
  'setting.photoTidy': 'Photo Cleanup & Stats',
  'setting.widgetPin': 'Add Home Screen Widget',
  'setting.guide': 'Setup Checklist & Guide',
  'setting.photoPerm': 'Photo Access Permission',
  'setting.addressConsent': 'Reverse Geocoding Consent',
  'setting.weatherSource': 'Weather Data License',

  'tip.skin': 'Switch app palettes, including Warm Sun, Ocean, Graphite, Vintage Album, classic Game Boy LCD, and Sakura.',
  'tip.scheme': 'Follow your phone light/dark appearance automatically, or lock the app to Light or Dark mode.',
  'tip.lang': 'Choose between Simplified Chinese, Traditional Chinese, English, Japanese, and Korean immediately.',
  'tip.startupHome': 'Open straight into the Polaroid memory card wall or the interactive photo map.',
  'tip.defaultAlbum': 'Always start in a specific album, or resume whichever album you viewed last.',
  'tip.startupAnim': 'Toggle the brief Shiguang brand splash animation on cold launch.',
  'tip.mapProvider': 'Switch between Offline Map, AMap, and Google Maps. Offline mode uses zero API quota.',
  'tip.mapStyle': 'Choose Standard, Dark, or Satellite visual styling for online basemaps.',
  'tip.googleElements': 'Hide clutter like POIs, roads, water, or buildings on Google Maps so your photos stand out.',
  'tip.roadNetwork': 'Download offline BRouter road tiles in bulk to snap trails to real streets without cloud routing APIs.',
  'tip.estimatedLocations': 'Infer approximate coordinates for GPS-less photos taken right alongside geolocated shots.',
  'tip.randomLocation': 'Restrict random memory cards to geolocated shots or include all photos.',
  'tip.randomCount': 'Prefer highlight days with more photos when picking random memories.',
  'tip.coverMarks': 'Toggle place, season, and historical weather chips on memory cards.',
  'tip.hapticCards': 'Crisp linear-motor haptics when pinching to shuffle, flipping cards, or swiping up in photo viewer to shred.',
  'tip.hapticTrail': 'Distance-scaled tactile pulses while the trail glides between stops.',
  'tip.routeMode': 'Connect stops with straight lines, or route along real driving/walking roads offline.',
  'tip.roadFollowing': 'Keep the map camera gliding along the matched road geometry instead of jumping stop-to-stop.',
  'tip.cameraMotion': 'Smoothly zoom out and swoop in when consecutive stops span distant cities.',
  'tip.trailPhoto': 'Pop up floating photo thumbnails beside the map marker at each playback stop.',
  'tip.recordPlayback': 'Capture a shareable replay video while your route plays back.',
  'tip.festivals': 'Detect public and lunar holidays offline on timelines and map trails.',
  'tip.birthday': 'Match local calendar birthdays to photo dates strictly on-device.',
  'tip.weatherCache': 'Fetch and cache historical weather for photo dates/locations for offline replay.',
  'tip.weatherEffects': 'Render camera-lens raindrops, snow, and atmospheric weather layers over matching memories.',
  'tip.privacy': 'Mask personal photos with curated cover art when demoing or taking screenshots.',
  'tip.cache': 'Inspect coordinate indexing, weather/address backfill progress, and local cache size.',
  'tip.photoTidy': 'Swipe up in Photo Viewer to shred unwanted shots into the cleanup queue, then batch-trash and review stats here.',
  'tip.widgetPin': 'Add independent Map Footprint or Memory Card widgets with live preview to your home screen.',
  'tip.guide': 'Reopen the first-time setup checklist for permissions, indexing, offline roads, and weather.',
};

const JA: Dict = {
  'settings.title': '設定',
  'settings.back': '戻る',
  'settings.info.open': '説明を見る',
  'settings.info.close': '説明を閉じる',
  'settings.group.appearance': '外観・テーマと言語',
  'settings.group.appearance.desc': 'カラーテーマ、システム連動ダークモード、表示言語、起動画面',
  'settings.group.map': '地図とベースマップ',
  'settings.group.map.desc': '地図エンジン、スタイル、Google 表示要素、オフライン道路網',
  'settings.group.cards': '思い出カードと触覚',
  'settings.group.cards.desc': 'ランダム抽出条件、表紙ラベル、ハプティクス設定',
  'settings.group.playback': '軌跡・天気と演出',
  'settings.group.playback.desc': 'ルート方式、カメラ演出、写真バブル、祝日・過去天気',
  'settings.group.system': 'プライバシー・データ・ウィジェット',
  'settings.group.system.desc': 'プライバシーデモ、キャッシュ、ウィジェット、ガイドと権限',

  'skin.title': 'テーマスキン',
  'skin.warm': '暖陽',
  'skin.ocean': '遠海',
  'skin.graphite': 'グラファイト',
  'skin.vintage': 'レトロアルバム',
  'skin.gameboy': 'Game Boy',
  'skin.sakura': '桜和紙',
  'scheme.title': 'カラーモード',
  'scheme.system': 'システム連動',
  'scheme.light': 'ライト',
  'scheme.dark': 'ダーク',
  'lang.title': '表示言語',
  'lang.auto': 'システムに従う',

  'setting.startupHome': '起動時のホーム',
  'setting.startupHome.map': '地図アルバム',
  'setting.startupHome.photos': '思い出カード',
  'setting.defaultAlbum': '起動時アルバム',
  'setting.defaultAlbum.last': '前回開いたアルバム',
  'setting.startupAnim': '起動アニメーション',
  'setting.randomLocation': '思い出の撮影地',
  'setting.randomCount': '当日の写真枚数',
  'setting.coverMarks': '表紙ラベル',
  'setting.hapticCards': 'カード・ピンチ触覚',
  'setting.hapticTrail': '軌跡移動の触覚',
  'setting.mapProvider': '地図エンジン',
  'setting.mapStyle': '地図スタイル',
  'setting.googleElements': 'Google 地図表示要素',
  'setting.roadNetwork': 'オフライン道路網',
  'setting.estimatedLocations': '近接写真の位置を推定',
  'setting.routeMode': '再生ルート方式',
  'setting.roadFollowing': '道路に沿ってカメラ追従',
  'setting.roadMoveLimit': 'ルート移動の最大時間',
  'setting.adaptiveCamera': '写真分布で自動フレーミング',
  'setting.cameraMotion': '都市間のズーム遷移',
  'setting.cameraSpeed': 'カメラ速度',
  'setting.trailIcon': '再生マーカーアイコン',
  'setting.trailStyle': '軌跡ラインスタイル',
  'setting.trailPhoto': '再生時の写真バブル',
  'setting.recordPlayback': '再生と同時に動画を録画',
  'setting.mapText': '地図ラベルスタイル',
  'setting.festivals': '祝日バッジ',
  'setting.festivalPicker': '祝日を選択',
  'setting.birthday': 'カレンダーの誕生日',
  'setting.weatherCache': '過去の天気とキャッシュ',
  'setting.mapWeather': '地図に天気を表示',
  'setting.weatherEffects': '天気エフェクト演出',
  'setting.privacy': 'プライバシーデモ',
  'setting.privacyCover': 'デモ用カバー',
  'setting.cache': 'キャッシュ管理',
  'setting.photoTidy': '写真整理と統計',
  'setting.widgetPin': 'ホーム画面ウィジェット追加',
  'setting.guide': '初期設定ガイド',
  'setting.photoPerm': '写真へのアクセス権限',
  'setting.addressConsent': '住所検索の許可',
  'setting.weatherSource': '天気データライセンス',

  'tip.skin': '暖陽・遠海・グラファイト・レトロアルバム・Game Boy・桜和紙の6テーマを切り替えられます。',
  'tip.scheme': '「システム連動」で端末のライト／ダーク設定に自動追従します。手動固定も可能です。',
  'tip.lang': '簡体字・繁体字・英語・日本語・韓国語を即座に切り替えられます。',
  'tip.startupHome': '起動時に思い出カードウォールを開くか、地図アルバムを直接開くか選びます。',
  'tip.defaultAlbum': '常に特定のアルバムで開くか、前回表示したアルバムを復元します。',
  'tip.startupAnim': '起動時の短いブランドアニメーションを表示するか切り替えます。',
  'tip.mapProvider': 'オフライン地図・AMap・Google マップを切り替え。オフラインは API 回数を消費しません。',
  'tip.mapStyle': 'オンライン地図の標準・ダーク・衛星スタイルを切り替えます。',
  'tip.googleElements': 'Google マップの施設・道路・水系・建物表示を整理し、写真を見やすくします。',
  'tip.roadNetwork': 'オフライン道路データを一括取得すると、通信なしで実道路に沿った軌跡を描けます。',
  'tip.estimatedLocations': 'GPS がない写真も、前後に撮影した位置情報付き写真から撮影地点を推定します。',
  'tip.randomLocation': '位置情報付き写真のみをカードに出すか、全写真を対象にするか選べます。',
  'tip.randomCount': '写真枚数が多い充実した日の思い出を優先して選出します。',
  'tip.coverMarks': 'カード表紙に表示する地名・季節・天気タグを切り替えます。',
  'tip.hapticCards': 'ピンチ更新や写真ビューアの上スワイプ整理時に繊細な振動フィードバックを鳴らします。',
  'tip.hapticTrail': '軌跡再生の距離に応じて強弱のついた触覚フィードバックを返します。',
  'tip.routeMode': '直線接続、またはオフライン道路網を使った車・徒歩ルートを選択します。',
  'tip.roadFollowing': '再生中にカメラが実際の道路に沿って滑らかに追従します。',
  'tip.cameraMotion': '都市をまたぐ移動時に一度引いてから目的地へズームインします。',
  'tip.trailPhoto': '軌跡の各スポットで撮影写真のバブルを表示します。',
  'tip.recordPlayback': '軌跡再生と同時に動画を書き出し、そのまま保存・共有できます。',
  'tip.festivals': '祝日や伝統行事をオフライン判定してタイムラインに表示します。',
  'tip.birthday': '端末カレンダーの誕生日をローカルのみで照合します。',
  'tip.weatherCache': '撮影日時と場所の過去天気を取得・保存し、オフラインでも表示します。',
  'tip.weatherEffects': '雨粒のレンズ滴下や雪などの天気アニメーションを重ねて表示します。',
  'tip.privacy': '画面共有やスクリーンショット時に実際の写真をカバー画像で保護します。',
  'tip.cache': '位置インデックス・天気・住所・道路データのキャッシュと進捗を確認できます。',
  'tip.photoTidy': '写真表示で上スワイプすると整理キューへ移動。ここで一括削除と解放容量の統計を確認できます。',
  'tip.widgetPin': '地図足跡ウィジェットや思い出カードウィジェットをホーム画面に追加します。',
  'tip.guide': '権限・インデックス・オフライン道路網の準備チェックリストを再度開きます。',
};

const KO: Dict = {
  'settings.title': '설정',
  'settings.back': '뒤로',
  'settings.info.open': '설명 보기',
  'settings.info.close': '설명 닫기',
  'settings.group.appearance': '외관, 테마 및 언어',
  'settings.group.appearance.desc': '스킨 테마, 시스템 다크 모드, 표시 언어 및 시작 화면',
  'settings.group.map': '지도 및 베이스맵',
  'settings.group.map.desc': '지도 엔진, 스타일, Google 요소 및 오프라인 도로망',
  'settings.group.cards': '추억 카드 및 햅틱',
  'settings.group.cards.desc': '랜덤 카드 필터, 표지 배지 및 리니어 모터 진동',
  'settings.group.playback': '경로, 날씨 및 화면',
  'settings.group.playback.desc': '경로 방식, 카메라 전환, 사진 버블, 기념일 및 과거 날씨',
  'settings.group.system': '개인정보, 데이터 및 위젯',
  'settings.group.system.desc': '프라이버시 데모, 캐시 관리, 홈 위젯, 가이드 및 권한',

  'skin.title': '테마 스킨',
  'skin.warm': '따스한 햇살',
  'skin.ocean': '먼 바다',
  'skin.graphite': '그래파이트',
  'skin.vintage': '빈티지 앨범',
  'skin.gameboy': 'Game Boy',
  'skin.sakura': '벚꽃 한지',
  'scheme.title': '라이트/다크 모드',
  'scheme.system': '시스템 따름',
  'scheme.light': '라이트',
  'scheme.dark': '다크',
  'lang.title': '표시 언어',
  'lang.auto': '시스템 따름',

  'setting.startupHome': '시작 화면',
  'setting.startupHome.map': '지도 앨범',
  'setting.startupHome.photos': '추억 카드',
  'setting.defaultAlbum': '기본 앨범',
  'setting.defaultAlbum.last': '마지막으로 본 앨범 유지',
  'setting.startupAnim': '시작 애니메이션',
  'setting.randomLocation': '추억 촬영지',
  'setting.randomCount': '당일 사진 수',
  'setting.coverMarks': '표지 배지',
  'setting.hapticCards': '카드·핀치 햅틱 피드백',
  'setting.hapticTrail': '경로 이동 햅틱 피드백',
  'setting.mapProvider': '지도 엔진',
  'setting.mapStyle': '지도 스타일',
  'setting.googleElements': 'Google 지도 표시 요소',
  'setting.roadNetwork': '오프라인 도로망',
  'setting.estimatedLocations': '인접 사진 위치 추정',
  'setting.routeMode': '재생 경로 방식',
  'setting.roadFollowing': '도로 따라 카메라 이동',
  'setting.roadMoveLimit': '구간 최대 이동 시간',
  'setting.adaptiveCamera': '사진 분포 자동 구도',
  'setting.cameraMotion': '도시 간 줌 전환',
  'setting.cameraSpeed': '카메라 속도',
  'setting.trailIcon': '재생 마커 아이콘',
  'setting.trailStyle': '경로 선 스타일',
  'setting.trailPhoto': '재생 사진 버블',
  'setting.recordPlayback': '재생 중 영상 동시 녹화',
  'setting.mapText': '지도 텍스트 스타일',
  'setting.festivals': '기념일 배지',
  'setting.festivalPicker': '기념일 선택',
  'setting.birthday': '캘린더 생일',
  'setting.weatherCache': '과거 날씨 및 백그라운드 캐시',
  'setting.mapWeather': '지도에 날씨 표시',
  'setting.weatherEffects': '날씨 동적 효과',
  'setting.privacy': '프라이버시 데모',
  'setting.privacyCover': '데모 커버 이미지',
  'setting.cache': '캐시 관리',
  'setting.photoTidy': '사진 정리 및 통계',
  'setting.widgetPin': '홈 화면 위젯 추가',
  'setting.guide': '초기 설정 체크리스트',
  'setting.photoPerm': '사진 접근 권한',
  'setting.addressConsent': '주소 조회 동의',
  'setting.weatherSource': '날씨 데이터 라이선스',

  'tip.skin': '햇살, 먼 바다, 그래파이트, 빈티지 앨범, 클래식 Game Boy, 벚꽃 한지 6종 테마를 전환합니다.',
  'tip.scheme': '「시스템 따름」은 기기의 라이트/다크 모드를 자동 반영하며, 수동 고정도 가능합니다.',
  'tip.lang': '중국어(간체/번체), 영어, 일본어, 한국어를 즉시 전환합니다.',
  'tip.startupHome': '앱을 열 때 추억 카드 월로 시작할지, 지도 앨범으로 시작할지 선택합니다.',
  'tip.defaultAlbum': '항상 특정 앨범으로 시작하거나 마지막으로 본 앨범을 이어서 엽니다.',
  'tip.startupAnim': '앱 실행 시 짧은 브랜드 스플래시 애니메이션 표시 여부를 설정합니다.',
  'tip.mapProvider': '오프라인 지도, AMap, Google 지도를 전환합니다. 오프라인 모드는 API를 쓰지 않습니다.',
  'tip.mapStyle': '온라인 지도의 기본, 야간 또는 위성 스타일을 설정합니다.',
  'tip.googleElements': 'Google 지도의 장소, 도로, 수계, 건물 표기를 줄여 사진이 더 잘 보이게 합니다.',
  'tip.roadNetwork': '오프라인 도로 데이터를 일괄 다운로드하면 인터넷 없이 실제 도로 경로를 그립니다.',
  'tip.estimatedLocations': 'GPS가 없는 사진도 비슷한 시각의 위치 사진으로 대략적 위치를 추정합니다.',
  'tip.randomLocation': '위치 정보가 있는 사진만 카드로 뽑을지, 전체 사진을 포함할지 정합니다.',
  'tip.randomCount': '사진이 많이 찍힌 날의 추억을 우선 추천할지 설정합니다.',
  'tip.coverMarks': '카드 표지에 촬영지, 계절, 날씨 태그 표시 여부를 선택합니다.',
  'tip.hapticCards': '핀치 셔플 및 사진 보기에서 위로 스와이프 파쇄 정리 시 섬세한 진동 피드백을 제공합니다.',
  'tip.hapticTrail': '경로 재생 거리에 맞춰 리듬감 있는 햅틱 피드백을 재생합니다.',
  'tip.routeMode': '직선 연결 또는 오프라인 도로망 기반 차량/도보 경로를 선택합니다.',
  'tip.roadFollowing': '재생 시 카메라가 실제 도로선을 따라 부드럽게 이동합니다.',
  'tip.cameraMotion': '먼 도시로 이동할 때 줌아웃 후 자연스럽게 다음 지점으로 이동합니다.',
  'tip.trailPhoto': '각 지점을 지날 때 지도 옆에 사진 버블을 띄워 보여줍니다.',
  'tip.recordPlayback': '경로 재생과 동시에 영상을 녹화하여 저장하거나 공유할 수 있습니다.',
  'tip.festivals': '오프라인으로 공휴일과 명절을 감지해 타임라인과 지도에 표시합니다.',
  'tip.birthday': '기기 캘린더 생일을 로컬에서만 대조해 촬영일 생일을 표시합니다.',
  'tip.weatherCache': '촬영 날짜와 위치의 과거 날씨를 기기에 캐시해 오프라인에서도 보여줍니다.',
  'tip.weatherEffects': '빗방울 렌즈 효과와 눈발 등 날씨에 맞는 시각 효과를 표시합니다.',
  'tip.privacy': '화면 공유나 스크린샷 시 실제 사진을 커버 이미지로 가려 보호합니다.',
  'tip.cache': '좌표 인덱싱, 날씨·주소 보완 진행률과 로컬 캐시 용량을 확인합니다.',
  'tip.photoTidy': '사진 크게 보기에서 위로 스와이프해 정리 대기열에 넣고, 여기서 일괄 휴지통 이동과 통계를 확인합니다.',
  'tip.widgetPin': '지도 발자취 또는 추억 카드 독립 위젯을 홈 화면에 추가합니다.',
  'tip.guide': '권한, 인덱싱, 오프라인 도로망, 날씨 준비 체크리스트를 다시 엽니다.',
};

const DICTS: Record<ResolvedLocale, Dict> = {
  'zh-CN': ZH_CN,
  'zh-TW': ZH_TW,
  en: EN,
  ja: JA,
  ko: KO,
};

export function translate(locale: ResolvedLocale, key: I18nKey): string {
  return DICTS[locale]?.[key] ?? ZH_CN[key];
}

export function skinLabel(locale: ResolvedLocale, skin: Skin): string {
  return translate(locale, `skin.${skin}` as I18nKey);
}

export function schemeLabel(locale: ResolvedLocale, mode: ColorSchemeMode): string {
  return translate(locale, `scheme.${mode}` as I18nKey);
}
