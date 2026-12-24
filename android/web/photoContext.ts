import type { Photo } from '../../src/data';

// Both packages are runtime-only CommonJS modules and do not publish TypeScript declarations.
// @ts-expect-error lunar-javascript 1.7.9 has no bundled declarations
import lunarModule from 'lunar-javascript';
// @ts-expect-error tz-lookup 6.1.25 has no bundled declarations
import tzLookupModule from 'tz-lookup';

export type Celebration = { id: string; label: string };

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
  getMonthInChinese(): string;
  getDayInChinese(): string;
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
  SolarUtil: { FESTIVAL: Record<string, string>; WEEK_FESTIVAL: Record<string, string> };
  LunarUtil: { FESTIVAL: Record<string, string> };
  HolidayUtil: {
    NAMES: string[];
    getHoliday(year: number, month: number, day: number): Holiday | null;
  };
};

const lunar = lunarModule as LunarPackage;
const lookupZone = tzLookupModule as (lat: number, lng: number) => string;

export const FESTIVAL_SELECTION_KEY = 'shiguang-selected-festivals';

export const SOLAR_TERMS = [
  '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
  '立夏', '小满', '芒种', '夏至', '小暑', '大暑',
  '立秋', '处暑', '白露', '秋分', '寒露', '霜降',
  '立冬', '小雪', '大雪', '冬至', '小寒', '大寒',
] as const;

export function isSolarTermLocale(locale?: string): boolean {
  return locale === 'zh-CN' || locale === 'zh-TW';
}

const statutory = new Set(lunar.HolidayUtil.NAMES.filter(name => name !== '国庆中秋'));
const traditional = new Set([...Object.values(lunar.LunarUtil.FESTIVAL), '除夕'].filter(name => !statutory.has(name)));
const solarTermSet = new Set<string>(SOLAR_TERMS);
const other = new Set([...Object.values(lunar.SolarUtil.FESTIVAL), ...Object.values(lunar.SolarUtil.WEEK_FESTIVAL)]
  .filter(name => !statutory.has(name) && !traditional.has(name) && !solarTermSet.has(name)));

export type FestivalGroupId = 'statutory' | 'traditional' | 'solar-terms' | 'other';
export type FestivalGroup = {
  readonly id: FestivalGroupId;
  readonly title: string;
  readonly names: readonly string[];
  readonly zhOnly?: boolean;
};

export const FESTIVAL_GROUPS: readonly FestivalGroup[] = [
  { id: 'statutory', title: '法定节假日', names: [...statutory] },
  { id: 'traditional', title: '传统节日', names: [...traditional] },
  { id: 'solar-terms', title: '二十四节气', names: [...SOLAR_TERMS], zhOnly: true },
  { id: 'other', title: '纪念日与其他节日', names: [...other] },
];

export function festivalGroupsForLocale(locale?: string): readonly FestivalGroup[] {
  const allowSolarTerms = locale === undefined ? true : isSolarTermLocale(locale);
  return allowSolarTerms ? FESTIVAL_GROUPS : FESTIVAL_GROUPS.filter(group => !group.zhOnly);
}

export function festivalNamesForLocale(locale?: string): string[] {
  return festivalGroupsForLocale(locale).flatMap(group => [...group.names]);
}

export const FESTIVAL_NAMES = FESTIVAL_GROUPS.flatMap(group => [...group.names]);
const supportedFestivals = new Set(FESTIVAL_NAMES);

export type FestivalFilter = boolean | ReadonlySet<string>;

export function readFestivalSelection(value: string | null): ReadonlySet<string> | null {
  if (value === null) return null;
  try {
    const names: unknown = JSON.parse(value);
    return Array.isArray(names) ? new Set(names.filter(name => supportedFestivals.has(name))) : null;
  } catch {
    return null;
  }
}

export function festivalSelected(festival: Celebration, filter: FestivalFilter, includeSolarTerms = true) {
  if (!includeSolarTerms && festival.id.startsWith('solar-term:') && festival.label !== '清明节') {
    return false;
  }
  if (typeof filter === 'boolean') return filter;
  const name = festival.label.replace(/假期$/, '');
  if (name === '国庆中秋') return filter.has('国庆节') || filter.has('中秋节');
  if (name === '清明节') return filter.has('清明节') || (includeSolarTerms && filter.has('清明'));
  return filter.has(name);
}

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

export function calendarText(date: string) {
  const parsed = parseDate(date);
  if (!parsed) return undefined;
  const { year, month, day } = parsed;
  const gregorian = `${year}年${month}月${day}日`;
  let lunarDay = '';
  // Calculate the weekday on the calendar date, independently of the device timezone.
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  const weekday = `星期${'日一二三四五六'[utc.getUTCDay()]}`;
  try {
    const lunarDate = lunar.Solar.fromYmd(year, month, day).getLunar();
    const lunarMonth = lunarDate.getMonthInChinese(), lunarDateName = lunarDate.getDayInChinese();
    if (lunarMonth && lunarDateName) lunarDay = `农历${lunarMonth}月${lunarDateName}`;
  } catch { /* Keep Gregorian and weekday when the date has no lunar conversion. */ }
  return { gregorian, weekday, lunar: lunarDay };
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

/** Offline solar, Chinese-lunar, 24 Solar Terms and published statutory-holiday recognition. */
export function festivalsForDate(date: string, options?: { includeSolarTerms?: boolean }): Celebration[] {
  const parsed = parseDate(date);
  if (!parsed) return [];
  const includeSolarTerms = options?.includeSolarTerms !== false;

  let solar: SolarDate;
  try {
    solar = lunar.Solar.fromYmd(parsed.year, parsed.month, parsed.day);
  } catch {
    return [];
  }

  const result: Celebration[] = [];
  const labels = new Set<string>();
  const add = (kind: string, label: string) => {
    if (!label || labels.has(label)) return;
    labels.add(label);
    result.push({ id: `${kind}:${label}`, label });
  };

  for (const label of solar.getFestivals()) add('solar', label);

  const lunarDate = solar.getLunar();
  // lunar-javascript represents leap months as negative, so they cannot repeat
  // a fixed lunar-month celebration from the corresponding regular month.
  if (lunarDate.getMonth() > 0) {
    for (const label of lunarDate.getFestivals()) add('lunar', label);
  }
  const jieQi = lunarDate.getJieQi();
  if (jieQi === '清明') add('solar-term', '清明节');

  const holiday = lunar.HolidayUtil.getHoliday(parsed.year, parsed.month, parsed.day);
  if (holiday && !holiday.isWork() && result.length === 0) {
    const isFestivalDay = holiday.getTarget() === date;
    const label = isFestivalDay ? holiday.getName() : `${holiday.getName()}假期`;
    add(isFestivalDay ? 'holiday' : 'holiday-break', label);
  }

  if (includeSolarTerms && jieQi && jieQi !== '清明' && solarTermSet.has(jieQi)) {
    add('solar-term', jieQi);
  }

  return result;
}

/** Creates a stable 0.1-degree/day weather cache key only from real photo facts. */
export function weatherTarget(photo: Photo): WeatherTarget | undefined {
  if (photo.source !== 'local' || photo.positionEstimated || !validPosition(photo)) return undefined;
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
