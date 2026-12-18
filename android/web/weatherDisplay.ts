import type { Photo } from '../../src/data.ts';
import { festivalsForDate, photoDay, weatherTarget, type Celebration, type WeatherTarget } from './photoContext.ts';
import type { TrailMilestone, TrailMapContext, TrailWeatherKind } from './TrailMapContext.ts';
import type { TrailStop } from './trail.ts';

export type WeatherDay = {
  code: number | null;
  min: number | null;
  max: number | null;
  hours: { time: number; temp: number | null; code: number | null }[];
  provisional: boolean;
  fetchedAt: number;
};
export type WeatherResult = {
  key: string;
  status: 'ready' | 'pending' | 'error' | 'unavailable';
  weather?: WeatherDay;
  retryAt?: number;
  stale?: boolean;
};
export type WeatherDisplay = NonNullable<TrailMapContext['weather']> & {
  provisional: boolean;
  hourly: boolean;
};

export function weatherStatusLabel(row: WeatherResult | undefined) {
  if (row?.status === 'unavailable' || row?.status === 'ready') return '历史天气暂无';
  if (row?.status === 'error') return '天气暂不可用，后台重试';
  return '正在补全历史天气';
}

const dayCache = new WeakMap<Photo, ReturnType<typeof photoDay>>();
const targetCache = new WeakMap<Photo, WeatherTarget | undefined>();
const festivalCache = new Map<string, Celebration[]>();

export function contextDay(photo: Photo) {
  if (!dayCache.has(photo)) dayCache.set(photo, photoDay(photo));
  return dayCache.get(photo);
}

export function contextWeatherTarget(photo: Photo) {
  if (!targetCache.has(photo)) targetCache.set(photo, weatherTarget(photo));
  return targetCache.get(photo);
}

export function uniqueWeatherTargets(photos: readonly Photo[], limit = Infinity): WeatherTarget[] {
  const targets = new Map<string, WeatherTarget>();
  for (const photo of photos) {
    const target = contextWeatherTarget(photo);
    if (target && !targets.has(target.key)) targets.set(target.key, target);
    if (targets.size >= limit) break;
  }
  return [...targets.values()];
}

export type BirthdayDates = ReadonlyMap<string, readonly string[]>;

export function photoCelebrations(photo: Photo, festivals: boolean, birthdays: BirthdayDates): Celebration[] {
  const date = contextDay(photo)?.date;
  if (!date) return [];
  if (festivals && !festivalCache.has(date)) festivalCache.set(date, festivalsForDate(date));
  const holidays = festivals ? festivalCache.get(date)! : [];
  const birthdayLabels = photo.source === 'local' ? birthdays.get(date) : undefined;
  return [...holidays, ...(birthdayLabels ?? []).map(label => ({ id: `birthday:${label}`, label, icon: '🎂' }))];
}

export function celebrationLabel(celebrations: readonly Celebration[]) {
  if (!celebrations.length) return undefined;
  const label = celebrations.slice(0, 3).map(item => item.label).join(' · ');
  return { icon: celebrations[0].icon, label: label + (celebrations.length > 3 ? ` +${celebrations.length - 3}` : '') };
}

/** A celebration occupies the first recorded location of its calendar day. */
export function trailCelebrations(stops: readonly TrailStop[], festivals: boolean, birthdays: BirthdayDates): TrailMilestone[] {
  const seen = new Set<string>();
  const result: TrailMilestone[] = [];
  for (let step = 0; step < stops.length; step++) {
    const stop = stops[step];
    const date = contextDay(stop.photo)?.date;
    if (!date || seen.has(date)) continue;
    const label = celebrationLabel(photoCelebrations(stop.photo, festivals, birthdays));
    if (!label) continue;
    seen.add(date);
    result.push({ step, lat: stop.lat, lng: stop.lng, ...label });
  }
  return result;
}

function weatherCode(code: number | null): { icon: string; label: string; kind: TrailWeatherKind } {
  switch (code) {
    case 0: return { icon: '☀️', label: '晴', kind: 'sun' };
    case 1: return { icon: '🌤️', label: '大部晴朗', kind: 'sun' };
    case 2: return { icon: '⛅', label: '多云', kind: 'cloud' };
    case 3: return { icon: '☁️', label: '阴', kind: 'cloud' };
    case 45: case 48: return { icon: '🌫️', label: '雾', kind: 'fog' };
    case 51: case 53: case 55: return { icon: '🌦️', label: '毛毛雨', kind: 'rain' };
    case 56: case 57: case 66: case 67: return { icon: '🌧️', label: '冻雨', kind: 'rain' };
    case 61: return { icon: '🌧️', label: '小雨', kind: 'rain' };
    case 63: return { icon: '🌧️', label: '中雨', kind: 'rain' };
    case 65: return { icon: '🌧️', label: '大雨', kind: 'rain' };
    case 71: case 73: case 75: case 77: case 85: case 86: return { icon: '❄️', label: '降雪', kind: 'snow' };
    case 80: case 81: case 82: return { icon: '🌦️', label: '阵雨', kind: 'rain' };
    case 95: case 96: case 97: case 99: return { icon: '⛈️', label: '雷雨', kind: 'storm' };
    default: return { icon: '🌡️', label: '气温', kind: 'none' };
  }
}

function finite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function degrees(value: number) {
  return `${Math.round(value * 10) / 10}`;
}

export function weatherDisplay(target: WeatherTarget | undefined, result: WeatherResult | undefined): WeatherDisplay | undefined {
  const day = result?.weather;
  if (!target || result?.key !== target.key || result.status !== 'ready' || !day) return undefined;
  let nearest: WeatherDay['hours'][number] | undefined;
  let distance = Infinity;
  for (const hour of day.hours) {
    if (!finite(hour.time) || (!finite(hour.temp) && !finite(hour.code))) continue;
    const delta = Math.abs(hour.time - target.time);
    if (delta < distance) { nearest = hour; distance = delta; }
  }
  const hour = distance <= 3_600_000 ? nearest : undefined;
  const code = hour ? hour.code : day.code;
  const temp = hour?.temp;
  const range = finite(day.min) && finite(day.max) ? `${degrees(day.min)}～${degrees(day.max)}℃`
    : finite(day.min) ? `${degrees(day.min)}℃` : finite(day.max) ? `${degrees(day.max)}℃` : '';
  if (!finite(code) && !finite(temp) && !range) return undefined;
  const weather = weatherCode(code);
  const thermal = finite(temp) ? (temp >= 35 ? 'hot' : temp <= 0 ? 'cold' : 'normal')
    : finite(day.min) && day.min >= 35 ? 'hot' : finite(day.max) && day.max <= 0 ? 'cold' : 'normal';
  return { ...weather, label: hour ? weather.label : `当日${weather.label}`,
    temperature: finite(temp) ? `${degrees(temp)}℃` : range,
    thermal, provisional: day.provisional, hourly: Boolean(hour && finite(temp)) };
}
