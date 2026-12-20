import type { Photo } from '../../src/data';
import { captureDay } from './photoDay.ts';

export const RANDOM_HOME_PREFERENCES = 'shiguang-random-home-preferences';
export const randomLocationChoices = [
  { value: 'prefer', label: '优先有定位' },
  { value: 'only', label: '仅有定位' },
  { value: 'any', label: '不限地点' },
] as const;
export const randomCountChoices = [
  { value: 'prefer4', label: '优先 4 张及以上' },
  { value: '4', label: '至少 4 张' },
  { value: '8', label: '至少 8 张' },
  { value: '12', label: '至少 12 张' },
  { value: 'any', label: '不限张数' },
] as const;

export type RandomHomePreferences = {
  location: typeof randomLocationChoices[number]['value'];
  count: typeof randomCountChoices[number]['value'];
  place: boolean;
  season: boolean;
  weather: boolean;
};

export function readRandomHomePreferences(raw: string | null): RandomHomePreferences {
  let saved: Partial<RandomHomePreferences> = {};
  try { saved = JSON.parse(raw ?? '{}') ?? {}; } catch { /* Use the defaults. */ }
  return {
    location: randomLocationChoices.find(option => option.value === saved.location)?.value ?? 'prefer',
    count: randomCountChoices.find(option => option.value === saved.count)?.value ?? 'prefer4',
    place: saved.place !== false,
    season: saved.season !== false,
    weather: saved.weather !== false,
  };
}

export function hasMemoryPosition(photo: Photo) {
  return !photo.positionEstimated && Number.isFinite(photo.lat) && Number.isFinite(photo.lng)
    && Math.abs(photo.lat!) <= 90 && Math.abs(photo.lng!) <= 180;
}

export function photoSeason(photo: Photo) {
  const day = captureDay(photo);
  if (!day) return undefined;
  const month = Number(day.slice(5, 7));
  const southernOffset = (photo.lat ?? 0) < 0 ? 2 : 0;
  const season = (Math.floor(month / 3) + southernOffset) % 4;
  return ['冬', '春', '夏', '秋'][season];
}

export type MemoryKind = 'day' | 'city' | 'region';
export type MemoryGroup = { id: string; kind: MemoryKind; title: string; photos: Photo[] };
type MemoryDay = MemoryGroup & { eligible: Photo[]; located: Photo[]; priority: number };

export function memoryDays(photos: readonly Photo[], preferences: Pick<RandomHomePreferences, 'location' | 'count'>,
  positionFor: (photo: Photo) => Photo) {
  const byDay = new Map<string, Photo[]>();
  for (const photo of photos) {
    const day = captureDay(photo);
    if (!day) continue;
    const group = byDay.get(day);
    if (group) group.push(photo);
    else byDay.set(day, [photo]);
  }
  const minimum = Number(preferences.count) || 0;
  const strictLocation = preferences.location === 'only';
  const days: MemoryDay[] = [];
  for (const [date, group] of byDay) {
    if (group.length < minimum) continue;
    const located = preferences.location === 'any' ? [] : group.filter(photo => hasMemoryPosition(positionFor(photo)));
    if (strictLocation && !located.length) continue;
    const priority = Number(Boolean(located.length)) + Number(preferences.count === 'prefer4' && group.length >= 4);
    days.push({ id: `day:${date}`, kind: 'day', title: date, photos: group,
      eligible: strictLocation ? located : group, located, priority });
  }
  return { days, undated: !strictLocation && !minimum ? photos.filter(photo => !captureDay(photo)) : [] };
}

export type MemoryDays = ReturnType<typeof memoryDays>;

function shuffled<T>(values: readonly T[]): T[] {
  const result = [...values];
  for (let end = result.length - 1; end > 0; end--) {
    const other = Math.floor(Math.random() * (end + 1));
    [result[end], result[other]] = [result[other], result[end]];
  }
  return result;
}

/** Try one photo per date first, then draw the remaining eligible photos. */
export function memoryPhotoOrder({ days, undated }: MemoryDays, avoidFirst?: string) {
  const tieredDays: MemoryDay[][] = [[], [], []];
  for (const day of days) tieredDays[day.priority].push(day);
  const first: Photo[] = [];
  const remaining: Photo[][] = [[], [], []];
  for (const tier of tieredDays.reverse()) for (const day of shuffled(tier)) {
    const choices = day.located.length ? day.located : day.eligible;
    const cover = choices[Math.floor(Math.random() * choices.length)];
    first.push(cover);
    for (const photo of day.eligible) if (photo.id !== cover.id) remaining[day.priority].push(photo);
  }
  const order = first.concat(...remaining.reverse().map(shuffled), shuffled(undated));
  if (order[0]?.id === avoidFirst && order.length > 1) [order[0], order[1]] = [order[1], order[0]];
  return order;
}

export function memoryVariation(key: string, seed = 0) {
  let value = 2166136261 ^ seed;
  for (let index = 0; index < key.length; index++) value = Math.imul(value ^ key.charCodeAt(index), 16777619);
  value ^= value >>> 16;
  value = Math.imul(value, 0x45d9f3b);
  return (value ^ (value >>> 16)) >>> 0;
}
