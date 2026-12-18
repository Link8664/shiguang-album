import type { Photo } from '../../src/data';

export const REVISIT_RADIUS_KM = 1;
export const REVISIT_MIN_GAP_DAYS = 30;

export type YearMemory = {
  year: number;
  range: [number, number];
  firstAt: number;
  lastAt: number;
  total: number;
  located: number;
  placeGroups: number;
  months: number[];
  monthCounts: number[];
  representatives: Photo[];
  demoCount: number;
};

export type RevisitMemory = {
  id: string;
  lat: number;
  lng: number;
  radiusKm: number;
  total: number;
  firstAt: number;
  lastAt: number;
  years: number[];
  yearCounts: { year: number; count: number }[];
  representatives: Photo[];
  demoCount: number;
};

export type TimeMemory = {
  id: string;
  label: string;
  year: number;
  month: number;
  day: number;
  firstAt: number;
  lastAt: number;
  range: [number, number];
  total: number;
  located: number;
  representatives: Photo[];
};

type TimedPhoto = { photo: Photo; time: number };
type GeoGroup = { anchor: TimedPhoto; photos: TimedPhoto[] };

function realPhotoTime(photo: Photo): number | null {
  if (photo.timeSource === 'file') return null;
  const time = Date.parse(photo.takenAt);
  return Number.isFinite(time) ? time : null;
}

function validPosition(photo: Photo): photo is Photo & { lat: number; lng: number } {
  return Number.isFinite(photo.lat) && Number.isFinite(photo.lng)
    && Math.abs(photo.lat!) <= 90 && Math.abs(photo.lng!) <= 180;
}

function representatives(items: TimedPhoto[], limit = 4): Photo[] {
  if (items.length <= limit) return items.map(item => item.photo);
  const selected: Photo[] = [];
  for (let index = 0; index < limit; index += 1) {
    selected.push(items[Math.round(index * (items.length - 1) / (limit - 1))].photo);
  }
  return selected;
}

type PhotoCalendarDate = { year: number; month: number; day: number; time: number };

/**
 * Photo timestamps serialize the camera's local wall clock as UTC. Reading the
 * UTC fields therefore preserves the date the photographer saw, independently
 * of the viewer's current timezone.
 */
function photoCalendarDate(photo: Photo): PhotoCalendarDate | null {
  if (photo.timeSource === 'file') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T/.exec(photo.takenAt);
  if (!match) return null;
  const time = Date.parse(photo.takenAt);
  if (!Number.isFinite(time)) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  return { year, month, day, time };
}

export function buildTimeMemories(photos: readonly Photo[]): TimeMemory[] {
  const days = new Map<string, { year: number; month: number; day: number; items: TimedPhoto[] }>();
  for (const photo of photos) {
    const calendar = photoCalendarDate(photo);
    if (!calendar) continue;
    const key = `${calendar.year}-${String(calendar.month).padStart(2, '0')}-${String(calendar.day).padStart(2, '0')}`;
    const group = days.get(key);
    const item = { photo, time: calendar.time };
    if (group) group.items.push(item);
    else days.set(key, { year: calendar.year, month: calendar.month, day: calendar.day, items: [item] });
  }

  return [...days.entries()].map(([key, group]) => {
    group.items.sort((first, second) => first.time - second.time || first.photo.id.localeCompare(second.photo.id));
    const start = Date.UTC(group.year, group.month - 1, group.day);
    return {
      id: `time-${key}`,
      label: `欢愉时光-${group.month}月${group.day}号`,
      year: group.year,
      month: group.month,
      day: group.day,
      firstAt: group.items[0].time,
      lastAt: group.items[group.items.length - 1].time,
      range: [start, start + 86_400_000 - 1] as [number, number],
      total: group.items.length,
      located: group.items.filter(item => validPosition(item.photo)).length,
      representatives: representatives(group.items),
    };
  }).sort((first, second) => second.range[0] - first.range[0] || first.id.localeCompare(second.id));
}

export function buildYearMemories(photos: readonly Photo[]): YearMemory[] {
  const years = new Map<number, TimedPhoto[]>();
  for (const photo of photos) {
    const time = realPhotoTime(photo);
    if (time === null) continue;
    const year = new Date(time).getUTCFullYear();
    const items = years.get(year);
    if (items) items.push({ photo, time });
    else years.set(year, [{ photo, time }]);
  }
  return [...years.entries()].map(([year, items]) => {
    items.sort((first, second) => first.time - second.time || first.photo.id.localeCompare(second.photo.id));
    const monthCounts = Array<number>(12).fill(0);
    let located = 0;
    let demoCount = 0;
    const positioned: TimedPhoto[] = [];
    for (const { photo, time } of items) {
      monthCounts[new Date(time).getUTCMonth()] += 1;
      if (validPosition(photo)) {
        located += 1;
        positioned.push({ photo, time });
      }
      if (photo.source === 'demo') demoCount += 1;
    }
    return {
      year,
      range: [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1) - 1] as [number, number],
      firstAt: items[0].time,
      lastAt: items[items.length - 1].time,
      total: items.length,
      located,
      placeGroups: groupByNearbyAnchor(positioned).length,
      months: monthCounts.flatMap((count, month) => count ? [month] : []),
      monthCounts,
      representatives: representatives(items),
      demoCount,
    };
  }).sort((first, second) => second.year - first.year);
}

function haversineKm(first: TimedPhoto, second: TimedPhoto): number {
  const lat1 = first.photo.lat! * Math.PI / 180;
  const lat2 = second.photo.lat! * Math.PI / 180;
  const deltaLat = lat2 - lat1;
  const deltaLng = (second.photo.lng! - first.photo.lng!) * Math.PI / 180;
  const value = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function earthCell(photo: Photo & { lat: number; lng: number }): [number, number, number] {
  const latitude = photo.lat * Math.PI / 180;
  const longitude = photo.lng * Math.PI / 180;
  const radius = 6371.0088 / REVISIT_RADIUS_KM;
  const cosLatitude = Math.cos(latitude);
  return [
    Math.floor(radius * cosLatitude * Math.cos(longitude)),
    Math.floor(radius * cosLatitude * Math.sin(longitude)),
    Math.floor(radius * Math.sin(latitude)),
  ];
}

function cellKey(x: number, y: number, z: number): string {
  return `${x}:${y}:${z}`;
}

function groupByNearbyAnchor(timed: readonly TimedPhoto[]): GeoGroup[] {
  // Groups are indexed by their fixed anchor in Earth-centred 1 km cells. A
  // dense location therefore compares against groups, not every prior photo.
  const cells = new Map<string, GeoGroup[]>();
  const groups: GeoGroup[] = [];
  for (const item of timed) {
    const [x, y, z] = earthCell(item.photo as Photo & { lat: number; lng: number });
    let matched: GeoGroup | undefined;
    for (let dx = -1; dx <= 1 && !matched; dx += 1) {
      for (let dy = -1; dy <= 1 && !matched; dy += 1) {
        for (let dz = -1; dz <= 1 && !matched; dz += 1) {
          const candidates = cells.get(cellKey(x + dx, y + dy, z + dz));
          matched = candidates?.find(group => haversineKm(group.anchor, item) <= REVISIT_RADIUS_KM);
        }
      }
    }
    if (matched) matched.photos.push(item);
    else {
      const group = { anchor: item, photos: [item] };
      groups.push(group);
      const key = cellKey(x, y, z);
      const bucket = cells.get(key);
      if (bucket) bucket.push(group);
      else cells.set(key, [group]);
    }
  }
  return groups;
}

export function buildRevisitMemories(photos: readonly Photo[]): RevisitMemory[] {
  const timed: TimedPhoto[] = [];
  for (const photo of photos) {
    const time = realPhotoTime(photo);
    if (time !== null && validPosition(photo)) timed.push({ photo, time });
  }
  timed.sort((first, second) => first.time - second.time || first.photo.id.localeCompare(second.photo.id));

  const minimumGap = REVISIT_MIN_GAP_DAYS * 86_400_000;
  return groupByNearbyAnchor(timed).flatMap(group => {
    const firstAt = group.photos[0].time;
    const lastAt = group.photos[group.photos.length - 1].time;
    if (group.photos.length < 2 || lastAt - firstAt < minimumGap) return [];
    const counts = new Map<number, number>();
    for (const item of group.photos) {
      const year = new Date(item.time).getUTCFullYear();
      counts.set(year, (counts.get(year) ?? 0) + 1);
    }
    const yearCounts = [...counts].map(([year, count]) => ({ year, count }));
    const years = yearCounts.map(item => item.year);
    const lat = group.anchor.photo.lat!;
    const lng = group.anchor.photo.lng!;
    return [{
      id: `revisit-${lat.toFixed(5)}-${lng.toFixed(5)}`,
      lat,
      lng,
      radiusKm: REVISIT_RADIUS_KM,
      total: group.photos.length,
      firstAt,
      lastAt,
      years,
      yearCounts,
      representatives: representatives(group.photos),
      demoCount: group.photos.filter(item => item.photo.source === 'demo').length,
    }];
  }).sort((first, second) => second.lastAt - first.lastAt
    || second.total - first.total || first.id.localeCompare(second.id));
}
