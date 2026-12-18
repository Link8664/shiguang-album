import type { Photo } from '../../src/data';
import type { Viewport } from './viewport.ts';

// Keep a single snapshot within the local WebView request limit. Grow the
// geographic cells only when needed, keeping the count of every located photo.
const MAX_BUCKETS = 640;
export const HEAT_COORDINATE_SCALE = 100_000;
const COORDINATE_SCALE = HEAT_COORDINATE_SCALE;

export type HeatBucket = [latitude: number, longitude: number, count: number];

/** Prepare once per photo snapshot; panning does not repeat validation/rounding. */
export function prepareHeatPoints(photos: readonly Photo[]): HeatBucket[] {
  const exact = new Map<number, HeatBucket>();
  const stride = 360 * COORDINATE_SCALE + 1;
  for (const photo of photos) {
    const { lat, lng } = photo;
    if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng) ||
        Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const latitude = Math.round(lat * COORDINATE_SCALE), longitude = Math.round(lng * COORDINATE_SCALE);
    const key = (latitude + 90 * COORDINATE_SCALE) * stride + longitude + 180 * COORDINATE_SCALE;
    const saved = exact.get(key);
    if (saved) saved[2]++;
    else exact.set(key, [latitude, longitude, 1]);
  }
  return [...exact.values()];
}

export function heatBucketsForView(points: readonly HeatBucket[], viewport: Viewport | null = null): HeatBucket[] {
  if (!viewport) return mergeCells(points, MAX_BUCKETS);
  const inside: HeatBucket[] = [], outside: HeatBucket[] = [];
  const south = viewport.south * COORDINATE_SCALE, north = viewport.north * COORDINATE_SCALE;
  const world = 360 * COORDINATE_SCALE;
  const wrap = (longitude: number) => ((longitude + world / 2) % world + world) % world - world / 2;
  const west = wrap(viewport.west * COORDINATE_SCALE), east = wrap(viewport.east * COORDINATE_SCALE);
  const entireWorld = viewport.east - viewport.west >= 360;
  for (const point of points) {
    const [lat, longitude] = point;
    const lng = longitude === world / 2 ? -world / 2 : longitude;
    const visibleLongitude = entireWorld || (west <= east ? lng >= west && lng <= east : lng >= west || lng <= east);
    (lat >= south && lat <= north && visibleLongitude ? inside : outside).push(point);
  }
  // Reserve most of the detail for the view. Distant photos can still appear
  // while the camera is moving toward them.
  const background = mergeCells(outside, inside.length ? 128 : MAX_BUCKETS);
  return [...mergeCells(inside, MAX_BUCKETS - background.length), ...background];
}

export function heatBuckets(photos: readonly Photo[], viewport: Viewport | null = null): HeatBucket[] {
  return heatBucketsForView(prepareHeatPoints(photos), viewport);
}

function mergeCells(initial: readonly HeatBucket[], limit: number): HeatBucket[] {
  let points = initial;
  for (let size = 8; ; size *= 2) {
    const buckets = new Map<number, HeatBucket>();
    for (const [lat, lng, count] of points) {
      // The shifted, nested cells let a larger cell reuse the previous counts.
      const row = Math.floor((lat + 90 * COORDINATE_SCALE) / size);
      const column = Math.floor((lng + 180 * COORDINATE_SCALE) / size);
      const key = row * (Math.floor(360 * COORDINATE_SCALE / size) + 1) + column;
      const bucket = buckets.get(key);
      if (bucket) bucket[2] += count;
      else buckets.set(key, [lat, lng, count]);
    }
    const merged = [...buckets.values()];
    if (merged.length <= limit) return merged;
    points = merged;
  }
}
