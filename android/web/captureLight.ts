import type { Photo } from '../../src/data.ts';
import { contextDay } from './weatherDisplay.ts';

const DAY = 86_400_000;
const RAD = Math.PI / 180;
const formatters = new Map<string, Intl.DateTimeFormat>();

type SunWindow = { sunrise: number; sunset: number };
export type CaptureLight = { minute: number; period: string; sun?: SunWindow };

export function clockText(minute: number) {
  const normalized = Math.max(0, Math.min(1439, Math.round(minute)));
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

function clockAt(time: number, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, calendar: 'gregory', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(time).map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Solar horizon with refraction, on the photo's local calendar day. */
export function sunriseAndSunset(date: string, lat: number, lng: number, zone: string): SunWindow | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(midnight)) return undefined;
  const year = date.slice(0, 4);
  const ordinal = (midnight - Date.parse(`${year}-01-01T00:00:00Z`)) / DAY;
  const yearDays = (Date.UTC(Number(year) + 1, 0, 1) - Date.UTC(Number(year), 0, 1)) / DAY;
  const angle = 2 * Math.PI * ordinal / yearDays;
  const eq = 229.18 * (.000075 + .001868 * Math.cos(angle) - .032077 * Math.sin(angle)
    - .014615 * Math.cos(2 * angle) - .040849 * Math.sin(2 * angle));
  const dec = .006918 - .399912 * Math.cos(angle) + .070257 * Math.sin(angle)
    - .006758 * Math.cos(2 * angle) + .000907 * Math.sin(2 * angle)
    - .002697 * Math.cos(3 * angle) + .00148 * Math.sin(3 * angle);
  const cosHourAngle = (Math.sin(-.833 * RAD) - Math.sin(lat * RAD) * Math.sin(dec)) / (Math.cos(lat * RAD) * Math.cos(dec));
  if (!Number.isFinite(cosHourAngle) || Math.abs(cosHourAngle) > 1) return undefined;
  const noon = 720 - 4 * lng - eq;
  const daylight = 4 * Math.acos(cosHourAngle) / RAD;
  const minutes = (utc: number) => {
    const instant = midnight + utc * 60_000;
    const reading = clockAt(instant, zone);
    const dayShift = midnight - Date.parse(`${reading.date}T00:00:00Z`);
    return dayShift ? clockAt(instant + dayShift, zone).minute : reading.minute;
  };
  const sunrise = minutes(noon - daylight), sunset = minutes(noon + daylight);
  return Number.isFinite(sunrise) && sunset > sunrise ? { sunrise, sunset } : undefined;
}

export function capturePeriod(minute: number, sun?: SunWindow) {
  const dusk = sun?.sunset ?? 18 * 60;
  if (minute < 5 * 60) return '凌晨';
  if (minute < 8 * 60) return '清晨';
  if (minute >= dusk + 60) return '晚上';
  if (minute >= dusk - 55) return '傍晚';
  return minute < 12 * 60 ? '上午' : '下午';
}

export function captureLight(photo: Photo): CaptureLight | undefined {
  const day = contextDay(photo);
  if (!day) return undefined;
  try {
    const wall = /T(\d{2}):(\d{2})/.exec(photo.takenAt);
    const minute = day.zone && day.time !== undefined ? clockAt(day.time, day.zone).minute
      : wall ? Number(wall[1]) * 60 + Number(wall[2]) : NaN;
    if (!Number.isFinite(minute) || minute < 0 || minute >= 1440) return undefined;
    const sun = day.zone && photo.lat !== undefined && photo.lng !== undefined
      ? sunriseAndSunset(day.date, photo.lat, photo.lng, day.zone) : undefined;
    return { minute, period: capturePeriod(minute, sun), sun };
  } catch { return undefined; }
}

export const SUN_ARC = { width: 144, height: 30, horizon: 22, inset: 4 };
export function sunArcPoint(minute: number, sun: SunWindow) {
  const rise = sun.sunrise, set = sun.sunset;
  const altitude = minute < rise ? -4 * Math.cos(minute / Math.max(1, rise) * Math.PI / 2)
    : minute >= set ? -4 * Math.sin((minute - set) / Math.max(1, 1440 - set) * Math.PI / 2)
    : 17 * Math.sin((minute - rise) / (set - rise) * Math.PI);
  return { x: SUN_ARC.inset + (SUN_ARC.width - SUN_ARC.inset * 2) * minute / 1440, y: SUN_ARC.horizon - altitude };
}

export type SunArcPlot = {
  curve: readonly (readonly [number, number])[];
  marker: readonly [number, number];
  horizon: number;
};

export function captureLightReadout(light?: CaptureLight) {
  if (!light) return undefined;
  const title = `${light.period} ${clockText(light.minute)}`;
  if (!light.sun) return { title };
  const sun = light.sun;
  const plotPoint = (minute: number): readonly [number, number] => {
    const { x, y } = sunArcPoint(minute, sun);
    return [Number((x / SUN_ARC.width).toFixed(4)), Number((y / SUN_ARC.height).toFixed(4))];
  };
  const samples = [...Array.from({ length: 25 }, (_, index) => index * 60), sun.sunrise, sun.sunset].sort((a, b) => a - b);
  const plot: SunArcPlot = { curve: samples.map(plotPoint), marker: plotPoint(light.minute), horizon: SUN_ARC.horizon / SUN_ARC.height };
  return { title, sunrise: `日出 ${clockText(sun.sunrise)}`, sunset: `日落 ${clockText(sun.sunset)}`, plot };
}

export type CaptureLightReadout = NonNullable<ReturnType<typeof captureLightReadout>>;
