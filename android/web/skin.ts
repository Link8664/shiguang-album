export const SKINS = [
  { value: 'warm', label: '暖阳', description: '象牙白与墨绿' },
  { value: 'ocean', label: '远海', description: '雾蓝与深海蓝' },
  { value: 'graphite', label: '石墨', description: '柔灰与炭黑' },
  { value: 'vintage', label: '怀旧相册', description: '旧纸米黄与牛皮棕' },
  { value: 'gameboy', label: 'Game Boy', description: '经典掌机橄榄绿' },
  { value: 'sakura', label: '樱笺', description: '浅樱和纸与黛红' },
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
