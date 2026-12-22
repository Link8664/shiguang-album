export type MapStyle = 'standard' | 'satellite';

export const MAP_STYLE_STORAGE_KEY = 'shiguang-map-style';

export const MAP_STYLE_OPTIONS: readonly { value: MapStyle; label: string }[] = [
  { value: 'standard', label: '标准地图' },
  { value: 'satellite', label: '卫星地图' },
];

export function readMapStyle(value: unknown): MapStyle {
  return value === 'satellite' ? 'satellite' : 'standard';
}

export interface GoogleMapElements {
  cities: boolean;
  roads: boolean;
  poi: boolean;
  transit: boolean;
  parks: boolean;
  soften: boolean;
}

export const GOOGLE_MAP_ELEMENTS_STORAGE_KEY = 'shiguang-google-map-elements';

export const DEFAULT_GOOGLE_MAP_ELEMENTS: GoogleMapElements = {
  cities: true,
  roads: false,
  poi: false,
  transit: false,
  parks: false,
  soften: true,
};

export const GOOGLE_MAP_ELEMENT_ITEMS: readonly { key: keyof GoogleMapElements; label: string }[] = [
  { key: 'cities', label: '省市地名' },
  { key: 'roads', label: '道路路牌' },
  { key: 'poi', label: '商家景点' },
  { key: 'transit', label: '公交地铁' },
  { key: 'parks', label: '公园地标' },
  { key: 'soften', label: '柔和底色' },
];

export function readGoogleMapElements(raw: string | null): GoogleMapElements {
  if (!raw) return { ...DEFAULT_GOOGLE_MAP_ELEMENTS };
  try {
    const parsed = JSON.parse(raw) as Partial<GoogleMapElements>;
    return {
      cities: parsed.cities !== false,
      roads: Boolean(parsed.roads),
      poi: Boolean(parsed.poi),
      transit: Boolean(parsed.transit),
      parks: Boolean(parsed.parks),
      soften: parsed.soften !== false,
    };
  } catch {
    return { ...DEFAULT_GOOGLE_MAP_ELEMENTS };
  }
}
