export type MapStyle = 'standard' | 'satellite';

export const MAP_STYLE_STORAGE_KEY = 'shiguang-map-style';

export const MAP_STYLE_OPTIONS: readonly { value: MapStyle; label: string }[] = [
  { value: 'standard', label: '标准地图' },
  { value: 'satellite', label: '卫星地图' },
];

export function readMapStyle(value: unknown): MapStyle {
  return value === 'satellite' ? 'satellite' : 'standard';
}
