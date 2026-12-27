export const SKINS = [
  { value: 'warm', label: '拾光原色', badge: '温润人文', description: '象牙白与墨绿，温润人文的经典回忆卡片墙' },
  { value: 'glass', label: '液态玻璃', badge: '极简通透', description: '纯净冷白与暗夜纯黑，高透折射液态玻璃浮岛' },
  { value: 'book', label: '朝花行迹', badge: '套色·版画', description: '陶元庆《朝花夕拾》暖橘落日、靛青山峦与朱砂小路木刻版画' },
  { value: 'plaque', label: '呐喊牌匾', badge: '木刻·反白', description: '鲁迅书籍装帧高对比松烟墨黑底白字牌匾、双墨框与朱砂斜印' },
  { value: 'atlas', label: '民国舆图', badge: '测绘·经纬', description: '民国铜版测绘舆图：宣青纸底、灰蓝水系、经纬网格与朱红航迹' },
  { value: 'vintage', label: '怀旧手账', badge: '硫酸纸·邮戳', description: '皮质书脊、半透硫酸纸、城市邮戳与火漆翻页' },
  { value: 'polaroid', label: '拍立得', badge: '快门吐片显影', description: 'SX-70 复古机身，按快门吐片并在镜头下慢慢显影' },
  { value: 'gameboy', label: 'Game Boy', badge: '掌机·贪吃蛇', description: '经典 DMG-01 掌机按键与贪吃蛇像素地图足迹' },
  { value: 'nixie', label: '世界线仪', badge: '辉光管·闪回', description: '发光 Nixie 辉光管变动率、CRT 扫描线与世界线跃迁' },
  { value: 'delorean', label: '回到未来', badge: '88 MPH 火焰', description: 'DMC-12 三排时间电路、通量电容与电弧火焰跃迁' },
  { value: 'portal', label: '传送门枪', badge: '虫洞漩涡', description: '荧光传送液玻璃管、维度编号与螺旋虫洞吞吐转场' },
] as const;

export type Skin = (typeof SKINS)[number]['value'];
export type EditorialSkin = 'book' | 'plaque' | 'atlas';

export function isEditorialSkin(value: unknown): value is EditorialSkin {
  return value === 'book' || value === 'plaque' || value === 'atlas';
}

export const APP_ICONS = [
  'classic',
  'glass',
  'book-sun',
  'book-plaque',
  'book-map',
  'vintage',
  'polaroid',
  'gameboy',
  'nixie',
  'delorean',
  'portal',
] as const;

export type AppIconId = (typeof APP_ICONS)[number];

export function isAppIconId(value: unknown): value is AppIconId {
  return typeof value === 'string' && (APP_ICONS as readonly string[]).includes(value);
}

export const SKIN_DEFAULT_ICON: Record<Skin, AppIconId> = {
  warm: 'classic',
  glass: 'glass',
  book: 'book-sun',
  plaque: 'book-plaque',
  atlas: 'book-map',
  vintage: 'vintage',
  polaroid: 'polaroid',
  gameboy: 'gameboy',
  nixie: 'nixie',
  delorean: 'delorean',
  portal: 'portal',
};

export const APP_ICON_SYNC_STORAGE_KEY = 'shiguang-app-icon-sync';

export const DEFAULT_SKIN: Skin = 'warm';
export const SKIN_STORAGE_KEY = 'shiguang-skin';

export const COLOR_SCHEME_MODES = ['system', 'light', 'dark'] as const;
export type ColorSchemeMode = (typeof COLOR_SCHEME_MODES)[number];
export const DEFAULT_COLOR_SCHEME_MODE: ColorSchemeMode = 'system';
export const COLOR_SCHEME_STORAGE_KEY = 'shiguang-color-scheme';

export function isSkin(value: unknown): value is Skin {
  return SKINS.some(skin => skin.value === value);
}

export function readSkin(value = typeof localStorage === 'undefined' ? null : localStorage.getItem(SKIN_STORAGE_KEY)): Skin {
  return isSkin(value) ? value : DEFAULT_SKIN;
}

export function isColorSchemeMode(value: unknown): value is ColorSchemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function readColorSchemeMode(
  value = typeof localStorage === 'undefined' ? null : localStorage.getItem(COLOR_SCHEME_STORAGE_KEY),
): ColorSchemeMode {
  return isColorSchemeMode(value) ? value : DEFAULT_COLOR_SCHEME_MODE;
}
