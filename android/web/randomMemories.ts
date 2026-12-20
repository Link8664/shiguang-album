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

function hasPosition(photo: Photo) {
  return !photo.positionEstimated && Number.isFinite(photo.lat) && Number.isFinite(photo.lng)
    && Math.abs(photo.lat!) <= 90 && Math.abs(photo.lng!) <= 180;
}

function randomIndex(length: number) {
  return Math.floor(Math.random() * length);
}

export function photoSeason(photo: Photo) {
  const day = captureDay(photo);
  if (!day) return undefined;
  const month = Number(day.slice(5, 7));
  const southernOffset = (photo.lat ?? 0) < 0 ? 2 : 0;
  const season = (Math.floor(month / 3) + southernOffset) % 4;
  return ['冬', '春', '夏', '秋'][season];
}

export function randomMemories(photos: readonly Photo[], preferences: Pick<RandomHomePreferences, 'location' | 'count'>,
  positionFor: (photo: Photo) => Photo): Photo[] {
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
  const priorities: Photo[][][] = [[], [], []];
  for (const group of byDay.values()) {
    if (group.length < minimum) continue;
    const positioned = preferences.location === 'any' ? [] : group.filter(photo => hasPosition(positionFor(photo)));
    if (strictLocation && !positioned.length) continue;
    const priority = Number(Boolean(positioned.length)) + Number(preferences.count === 'prefer4' && group.length >= 4);
    priorities[priority].push(positioned.length ? positioned : group);
  }
  const picked: Photo[] = [];
  const drawnGroups: Photo[][] = [];
  for (const tier of priorities.reverse()) {
    while (tier.length && picked.length < 3) {
      const [group] = tier.splice(randomIndex(tier.length), 1);
      const index = randomIndex(group.length);
      picked.push(group[index]);
      drawnGroups.push(group);
    }
  }
  if (picked.length === 3) return picked;
  const pickedIds = new Set(picked.map(photo => photo.id));
  const rest = !picked.length && !strictLocation && !minimum ? [...photos]
    : drawnGroups.flat().filter(photo => !pickedIds.has(photo.id));
  while (rest.length && picked.length < 3) {
    picked.push(...rest.splice(randomIndex(rest.length), 1));
  }
  return picked;
}
