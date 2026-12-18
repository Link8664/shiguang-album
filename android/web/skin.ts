export const SKINS = [
  { value: 'warm', label: '暖阳', description: '象牙白与墨绿' },
  { value: 'ocean', label: '远海', description: '雾蓝与深海蓝' },
  { value: 'graphite', label: '石墨', description: '柔灰与炭黑' },
] as const;

export type Skin = (typeof SKINS)[number]['value'];

export const DEFAULT_SKIN: Skin = 'warm';
export const SKIN_STORAGE_KEY = 'shiguang-skin';

export function isSkin(value: unknown): value is Skin {
  return SKINS.some(skin => skin.value === value);
}

export function readSkin(value = typeof localStorage === 'undefined' ? null : localStorage.getItem(SKIN_STORAGE_KEY)): Skin {
  return isSkin(value) ? value : DEFAULT_SKIN;
}
