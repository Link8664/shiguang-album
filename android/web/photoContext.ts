import type { Photo } from '../../src/data';

// Both packages are runtime-only CommonJS modules and do not publish TypeScript declarations.
// @ts-expect-error lunar-javascript 1.7.9 has no bundled declarations
import lunarModule from 'lunar-javascript';
// @ts-expect-error tz-lookup 6.1.25 has no bundled declarations
import tzLookupModule from 'tz-lookup';

export type Celebration = { id: string; label: string; icon: string };

export type WeatherTarget = {
  key: string;
  latCell: number;
  lngCell: number;
  zone: string;
  date: string;
  photoId: string;
  time: number;
};

type LunarDate = {
  getMonth(): number;
  getFestivals(): string[];
  getJieQi(): string;
};

type SolarDate = {
  getFestivals(): string[];
  getLunar(): LunarDate;
};

type Holiday = {
  getName(): string;
  getTarget(): string;
  isWork(): boolean;
};

type LunarPackage = {
  Solar: { fromYmd(year: number, month: number, day: number): SolarDate };
  HolidayUtil: {
    getHoliday(year: number, month: number, day: number): Holiday | null;
  };
};

const lunar = lunarModule as LunarPackage;
const lookupZone = tzLookupModule as (lat: number, lng: number) => string;

const ICONS: Readonly<Record<string, string>> = {
  元旦节: '🎆',
  春节: '🧧',
  元宵节: '🏮',
  清明: '🌿',
  清明节: '🌿',
  劳动节: '🛠️',
  端午节: '🐉',
  中秋节: '🌕',
  重阳节: '⛰️',
  国庆节: '🇨🇳',
  除夕: '🧨',
  圣诞节: '🎄',
};

function parseDate(date: string): { year: number; month: number; day: number } | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return undefined;
  return { year, month, day };
}

function displayedDate(photo: Photo): string | undefined {
  const date = /^(\d{4}-\d{2}-\d{2})T/.exec(photo.takenAt)?.[1];
  return date && parseDate(date) ? date : undefined;
}

function capturedAt(photo: Photo): number | undefined {
  const value = (photo as Photo & { capturedAtMs?: number }).capturedAtMs;
  return Number.isFinite(value) ? value : undefined;
}

function validPosition(photo: Photo): photo is Photo & { lat: number; lng: number } {
  return Number.isFinite(photo.lat) && Number.isFinite(photo.lng)
    && Math.abs(photo.lat!) <= 90 && Math.abs(photo.lng!) <= 180;
}

function timezoneAt(photo: Photo): string | undefined {
  if (!validPosition(photo)) return undefined;
  try {
    const zone = lookupZone(photo.lat, photo.lng);
    // tz-lookup is deliberately compact and approximate near borders. Requiring
    // the platform to recognize its result prevents inventing a UTC fallback.
    new Intl.DateTimeFormat('en', { timeZone: zone }).format(0);
    return zone;
  } catch {
    return undefined;
  }
}

function localDateAt(time: number, zone: string): string | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: zone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(time));
    const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const date = `${value.year}-${value.month}-${value.day}`;
    return parseDate(date) ? date : undefined;
  } catch {
    return undefined;
  }
}

function hasTrustedDate(photo: Photo): boolean {
  return capturedAt(photo) !== undefined || photo.timeSource === 'media' || photo.timeSource === 'exif';
}

/**
 * Resolves the calendar day that may safely be shown for a photo. When a real
 * capture instant and GPS position are both present, the day is derived in the
 * capture location's IANA zone. A missing `zone` is an explicit display-only
 * fallback and must not be used for weather lookup.
 */
export function photoDay(photo: Photo): { date: string; zone?: string; time?: number } | undefined {
  if (photo.source !== 'demo' && !hasTrustedDate(photo)) return undefined;

  const time = capturedAt(photo);
  if (time !== undefined && validPosition(photo)) {
    const zone = timezoneAt(photo);
    const date = zone && localDateAt(time, zone);
    if (zone && date) return { date, zone, time };
  }

  const date = displayedDate(photo);
  if (!date) return undefined;
  return time === undefined ? { date } : { date, time };
}

function celebration(kind: string, label: string, icon = ICONS[label] ?? '🎉'): Celebration {
  return { id: `${kind}:${label}`, label, icon };
}

/** Offline solar, Chinese-lunar and published statutory-holiday recognition. */
export function festivalsForDate(date: string): Celebration[] {
  const parsed = parseDate(date);
  if (!parsed) return [];

  let solar: SolarDate;
  try {
    solar = lunar.Solar.fromYmd(parsed.year, parsed.month, parsed.day);
  } catch {
    return [];
  }

  const result: Celebration[] = [];
  const labels = new Set<string>();
  const add = (kind: string, label: string, icon?: string) => {
    if (!label || labels.has(label)) return;
    labels.add(label);
    result.push(celebration(kind, label, icon));
  };

  for (const label of solar.getFestivals()) add('solar', label);

  const lunarDate = solar.getLunar();
  // lunar-javascript represents leap months as negative, so they cannot repeat
  // a fixed lunar-month celebration from the corresponding regular month.
  if (lunarDate.getMonth() > 0) {
    for (const label of lunarDate.getFestivals()) add('lunar', label);
  }
  if (lunarDate.getJieQi() === '清明') add('solar-term', '清明节');

  const holiday = lunar.HolidayUtil.getHoliday(parsed.year, parsed.month, parsed.day);
  if (holiday && !holiday.isWork() && result.length === 0) {
    const isFestivalDay = holiday.getTarget() === date;
    const label = isFestivalDay ? holiday.getName() : `${holiday.getName()}假期`;
    add(isFestivalDay ? 'holiday' : 'holiday-break', label, isFestivalDay ? undefined : '🗓️');
  }

  return result;
}

/** Creates a stable 0.1-degree/day weather cache key only from real photo facts. */
export function weatherTarget(photo: Photo): WeatherTarget | undefined {
  if (photo.source !== 'local' || !validPosition(photo)) return undefined;
  const time = capturedAt(photo);
  if (time === undefined) return undefined;
  const zone = timezoneAt(photo);
  const date = zone && localDateAt(time, zone);
  if (!zone || !date) return undefined;

  const latCell = Math.round(photo.lat * 10);
  const lngCell = Math.round(photo.lng * 10);
  return {
    key: `${latCell}:${lngCell}:${zone}:${date}`,
    latCell,
    lngCell,
    zone,
    date,
    photoId: photo.id,
    time,
  };
}
