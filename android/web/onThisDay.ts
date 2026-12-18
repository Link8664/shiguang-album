import type { Photo } from '../../src/data';

export type AnniversaryDate = { month: number; day: number };
export type AnniversaryYearSelection = null | number;
export type AnniversarySelection = AnniversaryDate & { year: AnniversaryYearSelection };

export type AnniversaryYear = {
  year: number;
  total: number;
  located: number;
  photos: Photo[];
  representatives: Photo[];
};

export type AnniversaryModel = {
  date: AnniversaryDate;
  total: number;
  located: number;
  years: AnniversaryYear[];
  photos: Photo[];
  representatives: Photo[];
};

type CalendarPhoto = { photo: Photo; year: number; time: number };

function validPosition(photo: Photo): boolean {
  return Number.isFinite(photo.lat) && Number.isFinite(photo.lng)
    && Math.abs(photo.lat!) <= 90 && Math.abs(photo.lng!) <= 180;
}

function calendarPhoto(photo: Photo): CalendarPhoto | null {
  if (photo.timeSource === 'file') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T/.exec(photo.takenAt);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.parse(photo.takenAt);
  if (!Number.isFinite(time)) return null;
  const parsed = new Date(time);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) return null;
  return { photo, year, time };
}

function chooseRepresentatives(items: readonly CalendarPhoto[], limit = 4): Photo[] {
  if (items.length <= limit) return items.map(item => item.photo);
  return Array.from({ length: limit }, (_, index) =>
    items[Math.round(index * (items.length - 1) / (limit - 1))].photo);
}

/** Uses the device's local calendar day, unlike photo dates which are camera wall time serialized as UTC. */
export function localAnniversaryDate(now: Date = new Date()): AnniversaryDate {
  return { month: now.getMonth() + 1, day: now.getDate() };
}

export function isValidAnniversaryDate(date: AnniversaryDate): boolean {
  if (!Number.isInteger(date.month) || !Number.isInteger(date.day) || date.month < 1 || date.month > 12 || date.day < 1) return false;
  // Leap year permits February 29 without attaching the recurring day to a particular year.
  return date.day <= new Date(Date.UTC(2020, date.month, 0)).getUTCDate();
}

export function buildAnniversaryModel(
  photos: readonly Photo[],
  date: AnniversaryDate = localAnniversaryDate(),
): AnniversaryModel {
  if (!isValidAnniversaryDate(date)) throw new RangeError('无效的纪念日期');
  const byYear = new Map<number, CalendarPhoto[]>();
  const all: CalendarPhoto[] = [];

  // The full library is visited once. Sorting only touches photos that matched the requested month/day.
  for (const photo of photos) {
    const item = calendarPhoto(photo);
    if (!item) continue;
    const parsed = new Date(item.time);
    if (parsed.getUTCMonth() + 1 !== date.month || parsed.getUTCDate() !== date.day) continue;
    all.push(item);
    const group = byYear.get(item.year);
    if (group) group.push(item);
    else byYear.set(item.year, [item]);
  }

  all.sort((first, second) => second.year - first.year || first.time - second.time || first.photo.id.localeCompare(second.photo.id));
  const years = [...byYear.entries()].sort(([first], [second]) => second - first).map(([year, items]) => {
    items.sort((first, second) => first.time - second.time || first.photo.id.localeCompare(second.photo.id));
    return {
      year,
      total: items.length,
      located: items.filter(item => validPosition(item.photo)).length,
      photos: items.map(item => item.photo),
      representatives: chooseRepresentatives(items),
    };
  });
  return {
    date,
    total: all.length,
    located: all.filter(item => validPosition(item.photo)).length,
    years,
    photos: all.map(item => item.photo),
    representatives: chooseRepresentatives(all),
  };
}

export function anniversaryPhotos(
  model: AnniversaryModel,
  year: AnniversaryYearSelection = null,
): readonly Photo[] {
  return year === null ? model.photos : model.years.find(item => item.year === year)?.photos ?? [];
}

export function anniversaryPhotoIds(
  model: AnniversaryModel,
  year: AnniversaryYearSelection = null,
): Set<string> {
  return new Set(anniversaryPhotos(model, year).map(photo => photo.id));
}

/** Exact recurring-day filter for map input; never expands into a continuous date range. */
export function filterAnniversaryPhotos(
  photos: readonly Photo[],
  selection: AnniversarySelection,
): readonly Photo[] {
  return anniversaryPhotos(buildAnniversaryModel(photos, selection), selection.year);
}
