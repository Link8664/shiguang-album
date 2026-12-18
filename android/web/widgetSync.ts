import type { GeoAlbum } from './geoAlbums.ts';
import type { Viewport } from './viewport.ts';

export type WidgetPlacePayload = {
  id: string;
  name: string;
  level: 'city' | 'region';
  count: number;
  south: number;
  west: number;
  north: number;
  east: number;
};

export type WidgetOpenRequest = {
  period: string;
  mode: 'heat' | 'route' | 'both';
  albumId?: string;
  placeId?: string;
  placeName?: string;
  bounds?: Viewport;
  viewBounds?: Viewport;
  autoplay?: boolean;
  invalidPlace?: true;
};

export type WidgetBoundsView = { lat: number; lng: number; span: number };

export function summarizeWidgetPlaces(albums: readonly GeoAlbum[], limit = 100): WidgetPlacePayload[] {
  const result: WidgetPlacePayload[] = [];
  for (const album of albums) {
    if (result.length >= limit) break;
    let south = 90, north = -90;
    const longitudes: number[] = [];
    let count = 0;
    for (const photo of album.photos) {
      if (photo.lat === undefined || photo.lng === undefined) continue;
      if (!Number.isFinite(photo.lat) || !Number.isFinite(photo.lng)) continue;
      if (photo.lat < -90 || photo.lat > 90 || photo.lng < -180 || photo.lng > 180) continue;
      south = Math.min(south, photo.lat);
      north = Math.max(north, photo.lat);
      longitudes.push((photo.lng + 360) % 360);
      count++;
    }
    if (!count || south > north) continue;
    longitudes.sort((a, b) => a - b);
    let largestGap = -1;
    let longitudeStart = longitudes[0];
    for (let index = 0; index < longitudes.length; index++) {
      const next = index + 1 < longitudes.length ? longitudes[index + 1] : longitudes[0] + 360;
      const gap = next - longitudes[index];
      if (gap > largestGap) {
        largestGap = gap;
        longitudeStart = next % 360;
      }
    }
    const longitudeSpan = 360 - largestGap;
    const latPad = Math.max(0.05, (north - south) * 0.15);
    const lngPad = Math.max(0.05, longitudeSpan * 0.15);
    const wrap = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;
    const paddedLongitudeSpan = longitudeSpan + lngPad * 2;
    const west = paddedLongitudeSpan >= 360 ? -180 : wrap(longitudeStart - lngPad);
    const east = paddedLongitudeSpan >= 360 ? 180 : wrap(longitudeStart + longitudeSpan + lngPad);
    const mapLatitude = (latitude: number) => Math.max(-85, Math.min(85, latitude));
    result.push({
      id: album.id,
      name: album.name,
      level: album.level,
      count: album.photos.length,
      south: mapLatitude(south - latPad),
      west,
      north: mapLatitude(north + latPad),
      east,
    });
  }
  return result;
}

export function encodeWidgetPlaces(places: readonly WidgetPlacePayload[]): string {
  const bytes = new TextEncoder().encode(JSON.stringify(places));
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return btoa(chunks.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function resolveWidgetTimeRange(period: string, now = new Date()): [number, number] | null {
  if (period === 'all') return null;
  if (period === 'recent30') {
    const end = now.getTime();
    const start = end - 30 * 86_400_000;
    // Native timestamps are real instants, while library.ts stores their local
    // wall time in an ISO-shaped UTC value. Convert both endpoints separately
    // because a 30-day window can cross a daylight-saving transition.
    const wallTime = (timestamp: number) => timestamp - new Date(timestamp).getTimezoneOffset() * 60_000;
    return [wallTime(start), wallTime(end)];
  }
  const yearMatch = /^year:(19|20)\d{2}$/.exec(period);
  if (yearMatch) {
    const year = Number(period.slice(5));
    return [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1) - 1];
  }
  const year = now.getFullYear();
  if (period === 'year') {
    return [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1) - 1];
  }
  const month = now.getMonth();
  return [Date.UTC(year, month, 1), Date.UTC(year, month + 1, 1) - 1];
}

export function widgetBoundsView(bounds: Viewport): WidgetBoundsView {
  const longitudeSpan = bounds.east >= bounds.west
    ? bounds.east - bounds.west
    : bounds.east + 360 - bounds.west;
  const unwrappedCenter = bounds.west + longitudeSpan / 2;
  const lng = ((unwrappedCenter + 180) % 360 + 360) % 360 - 180;
  return {
    lat: (bounds.south + bounds.north) / 2,
    lng,
    span: Math.max(bounds.north - bounds.south, longitudeSpan, 0.05),
  };
}

function validWidgetBounds(b?: Partial<Viewport>): Viewport | undefined {
  return b && Number.isFinite(b.south) && Number.isFinite(b.west)
    && Number.isFinite(b.north) && Number.isFinite(b.east)
    && b.south! >= -90 && b.south! <= 90 && b.north! >= -90 && b.north! <= 90
    && b.west! >= -180 && b.west! <= 180 && b.east! >= -180 && b.east! <= 180
    && b.south! <= b.north!
    ? { south: b.south!, west: b.west!, north: b.north!, east: b.east! }
    : undefined;
}

export function parseWidgetOpenRequest(raw: {
  period?: string;
  mode?: string;
  albumId?: string;
  placeId?: string;
  placeName?: string;
  bounds?: Partial<Viewport>;
  viewBounds?: Partial<Viewport>;
  autoplay?: boolean;
  invalidPlace?: boolean;
} | null | undefined): WidgetOpenRequest | null {
  if (!raw?.period) return null;
  const period = raw.period === 'year' || raw.period === 'recent30' || raw.period === 'all'
    || /^year:(19|20)\d{2}$/.test(raw.period)
    ? raw.period : 'month';
  const mode = raw.mode === 'route' || raw.mode === 'both' ? raw.mode : 'heat';
  const bounds = validWidgetBounds(raw.bounds);
  const viewBounds = validWidgetBounds(raw.viewBounds);
  const placeId = raw.placeId?.trim() || undefined;
  const invalidPlace = raw.invalidPlace === true
    || Boolean(placeId && placeId !== 'all' && !bounds);
  return {
    period,
    mode,
    albumId: raw.albumId?.trim() || undefined,
    ...(placeId ? { placeId } : {}),
    placeName: raw.placeName?.trim() || undefined,
    bounds,
    ...(viewBounds ? { viewBounds } : {}),
    ...(typeof raw.autoplay === 'boolean' ? { autoplay: raw.autoplay } : {}),
    ...(invalidPlace ? { invalidPlace: true as const } : {}),
  };
}
