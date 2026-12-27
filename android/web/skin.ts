export const SKINS = [
  { value: 'warm', label: '拾光原色', badge: '温润人文', description: '象牙白与墨绿，温润人文的经典回忆卡片墙' },
  { value: 'glass', label: '液态玻璃', badge: '极简通透', description: '纯净冷白与暗夜纯黑，高透折射液态玻璃浮岛' },
  { value: 'book', label: '朝花书衣', badge: '版画·舆图', description: '书纸白与松烟墨，民国装帧反白字标、套色版画与朱砂行迹' },
  { value: 'vintage', label: '怀旧手账', badge: '硫酸纸·邮戳', description: '皮质书脊、半透硫酸纸、城市邮戳与火漆翻页' },
  { value: 'polaroid', label: '拍立得', badge: '快门吐片显影', description: 'SX-70 复古机身，按快门吐片并在镜头下慢慢显影' },
  { value: 'gameboy', label: 'Game Boy', badge: '掌机·贪吃蛇', description: '经典 DMG-01 掌机按键与贪吃蛇像素地图足迹' },
  { value: 'nixie', label: '世界线仪', badge: '辉光管·闪回', description: '发光 Nixie 辉光管变动率、CRT 扫描线与世界线跃迁' },
  { value: 'delorean', label: '回到未来', badge: '88 MPH 火焰', description: 'DMC-12 三排时间电路、通量电容与电弧火焰跃迁' },
  { value: 'portal', label: '传送门枪', badge: '虫洞漩涡', description: '荧光传送液玻璃管、维度编号与螺旋虫洞吞吐转场' },
] as const;

export type Skin = (typeof SKINS)[number]['value'];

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
