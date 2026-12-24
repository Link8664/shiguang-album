import type { calendarText, Celebration } from './photoContext.ts';
import type { TrailWeather } from './TrailMapContext.ts';
import type { CaptureLightReadout, SunArcPlot } from './captureLight.ts';

export const MAP_TEXT_STORAGE_KEY = 'shiguang-map-text';
export const MAP_TEXT_LAYERS = ['weather', 'holiday', 'date', 'place', 'sun'] as const;
export const MAP_TEXT_LAYER_NAMES = { weather: '天气', holiday: '节日', date: '日期', place: '地名', sun: '日出日落' } as const;
export const MAP_TEXT_STYLES = ['overlay', 'glass', 'plain', 'stamp'] as const;
export const MAP_TEXT_MIN_SIZE = 12;
export const MAP_TEXT_MAX_SIZE = 68;

export type MapTextLayer = typeof MAP_TEXT_LAYERS[number];
export type MapTextStyle = typeof MAP_TEXT_STYLES[number];
export type MapTextLanguage = 'zh-Hans' | 'zh-Hant';
export type MapTextLayout = { style: MapTextStyle; size: number; x: number; y: number; vertical: boolean };
export type MapTextReadout = MapTextLayout & { layer: MapTextLayer; lines: readonly string[]; sunArc?: SunArcPlot };
export type MapTextPreferences = {
  language: MapTextLanguage;
  layouts: Record<MapTextLayer, MapTextLayout>;
  dateEnabled: boolean;
  dateSource: 'photo' | 'today';
  dateFields: { gregorian: boolean; weekday: boolean; lunar: boolean };
  placeEnabled: boolean;
  sunEnabled: boolean;
};

const templates: Record<MapTextLayer, MapTextLayout> = {
  weather: { style: 'overlay', size: 12, x: 100, y: 0, vertical: false },
  holiday: { style: 'overlay', size: 12, x: 50, y: 0, vertical: false },
  date: { style: 'overlay', size: 12, x: 0, y: 0, vertical: false },
  place: { style: 'overlay', size: 12, x: 0, y: 100, vertical: false },
  sun: { style: 'overlay', size: 12, x: 100, y: 100, vertical: false },
};
const sizes: Record<MapTextLayer, Record<MapTextStyle, number>> = {
  weather: { overlay: 12, glass: 26, plain: 23, stamp: 25 },
  holiday: { overlay: 12, glass: 20, plain: 20, stamp: 24 },
  date: { overlay: 12, glass: 17, plain: 16, stamp: 18 },
  place: { overlay: 12, glass: 18, plain: 17, stamp: 19 },
  sun: { overlay: 12, glass: 14, plain: 14, stamp: 15 },
};

export function defaultMapTextSize(layer: MapTextLayer, style: MapTextStyle) {
  return sizes[layer][style];
}

export function defaultMapTextLayout(layer: MapTextLayer): MapTextLayout {
  return { ...templates[layer] };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function bounded(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback;
}

export function readMapTextPreferences(raw: string | null, legacyWeatherStyle: string | null = null,
  legacyCaptureLight: string | null = null): MapTextPreferences {
  let saved: Record<string, unknown> = {};
  try { saved = record(JSON.parse(raw ?? 'null')); } catch { /* Use the default layout for invalid preferences. */ }
  const layouts = record(saved.layouts);
  const layout = (layer: MapTextLayer): MapTextLayout => {
    const defaults = defaultMapTextLayout(layer);
    if (layer === 'weather' && legacyWeatherStyle === 'glass') { defaults.style = 'glass'; defaults.x = 50; }
    const input = record(layouts[layer]);
    const style = MAP_TEXT_STYLES.find(value => input.style === value) ?? defaults.style;
    return {
      style, size: bounded(input.size, defaultMapTextSize(layer, style), MAP_TEXT_MIN_SIZE, MAP_TEXT_MAX_SIZE),
      x: bounded(input.x, defaults.x, 0, 100), y: bounded(input.y, defaults.y, 0, 100),
      vertical: input.vertical === true,
    };
  };
  const dateFields = record(saved.dateFields);
  return {
    language: saved.language === 'zh-Hant' ? 'zh-Hant' : 'zh-Hans',
    layouts: { weather: layout('weather'), holiday: layout('holiday'), date: layout('date'), place: layout('place'), sun: layout('sun') },
    dateEnabled: saved.dateEnabled !== false,
    dateSource: saved.dateSource === 'today' ? 'today' : 'photo',
    dateFields: { gregorian: dateFields.gregorian !== false, weekday: dateFields.weekday !== false, lunar: dateFields.lunar !== false },
    placeEnabled: saved.placeEnabled !== false,
    sunEnabled: typeof saved.sunEnabled === 'boolean' ? saved.sunEnabled : legacyCaptureLight !== 'false',
  };
}

// Built-in weather, festival, lunar calendar and place names.
const traditional: Record<string, string> = {
  节: '節', 劳: '勞', 动: '動', 国: '國', 庆: '慶', 战: '戰', 胜: '勝', 龙: '龍', 头: '頭', 阳: '陽',
  腊: '臘', 妇: '婦', 树: '樹', 费: '費', 权: '權', 儿: '兒', 党: '黨', 军: '軍', 师: '師',
  万: '萬', 圣: '聖', 诞: '誕', 学: '學', 亲: '親', 残: '殘', 云: '雲', 阴: '陰', 雾: '霧', 冻: '凍',
  阵: '陣', 气: '氣', 温: '溫', 农: '農', 历: '曆', 闰: '閏',
  惊: '驚', 蛰: '蟄', 满: '滿', 种: '種', 处: '處',
  广: '廣', 东: '東', 苏: '蘇', 宁: '寧', 辽: '遼', 滨: '濱', 陕: '陝', 贵: '貴', 内: '內', 壮: '壯',
  维: '維', 尔: '爾', 区: '區', 门: '門', 台: '臺', 湾: '灣',
  乌: '烏', 齐: '齊', 兰: '蘭', 银: '銀', 郑: '鄭', 济: '濟', 长: '長',
  汉: '漢', 沈: '瀋', 张: '張', 连: '連', 厦: '廈', 绍: '紹', 锡: '錫',
  无: '無', 兴: '興', 锦: '錦', 义: '義', 赣: '贛', 许: '許', 盘: '盤', 乐: '樂', 鹤: '鶴',
};

export function mapTextLanguage(text: string, language: MapTextLanguage) {
  if (language !== 'zh-Hant') return text;
  const normalized = text.replace(/谷雨/g, '穀雨');
  return Array.from(normalized, char => traditional[char] ?? char).join('');
}

export function mapCelebrationLanguage(item: Celebration, language: MapTextLanguage): Celebration {
  return item.id.startsWith('birthday:') ? item : { ...item, label: mapTextLanguage(item.label, language) };
}

export function dateForDevice(now = new Date()) {
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function mapTextReadouts(preferences: MapTextPreferences,
  { date, holiday, weather, place, sunlight }: { date?: ReturnType<typeof calendarText>; holiday?: string; weather?: TrailWeather;
    place?: readonly string[]; sunlight?: CaptureLightReadout }): MapTextReadout[] {
  const result: MapTextReadout[] = [];
  const add = (layer: MapTextLayer, lines: readonly string[]) => {
    const text = lines.filter(Boolean);
    if (text.length) result.push({ layer, ...preferences.layouts[layer], lines: text });
  };
  if (weather) add('weather', [weather.temperature, mapTextLanguage(weather.label, preferences.language)]);
  if (holiday) add('holiday', [holiday]);
  if (date && preferences.dateEnabled) add('date', (['gregorian', 'weekday', 'lunar'] as const)
    .filter(field => preferences.dateFields[field]).map(field => mapTextLanguage(date[field], preferences.language)));
  if (place && preferences.placeEnabled) add('place', place.map(line => mapTextLanguage(line, preferences.language)));
  if (sunlight && preferences.sunEnabled) {
    const layout = preferences.layouts.sun;
    const lines = [mapTextLanguage(sunlight.title, preferences.language)];
    if (sunlight.plot) {
      if (layout.vertical) lines.push(sunlight.sunrise, sunlight.sunset);
      else lines.push(`${sunlight.sunrise}　${sunlight.sunset}`);
    }
    result.push({ layer: 'sun', ...layout, lines, sunArc: sunlight.plot });
  }
  return result;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : undefined;

/** Group numerals and temperatures so they remain upright in vertical columns. */
export function mapTextVerticalUnits(text: string) {
  return (text.match(/[+−-]?\d+(?:[.:～–]\d+)*(?:℃)?|[^\d\s+−-]+|[+−-]/gu) ?? []).flatMap(part => {
    if (/[0-9]/.test(part)) return [part];
    return segmenter ? Array.from(segmenter.segment(part), item => item.segment) : Array.from(part);
  });
}
