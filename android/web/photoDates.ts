import type { Photo } from '../../src/data';

export const PHOTO_DAY_MS = 24 * 60 * 60 * 1000;

export function utcPhotoDayStart(value: number): number {
  return Math.floor(value / PHOTO_DAY_MS) * PHOTO_DAY_MS;
}

export function utcPhotoDayEnd(value: number): number {
  return utcPhotoDayStart(value) + PHOTO_DAY_MS - 1;
}

/** Inclusive UTC day bounds for the supplied Android photo wall times. */
export function wholePhotoDays(photos: readonly Photo[]): [number, number] | null {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;

  for (const photo of photos) {
    const timestamp = Date.parse(photo.takenAt);
    if (!Number.isFinite(timestamp)) continue;
    first = Math.min(first, utcPhotoDayStart(timestamp));
    last = Math.max(last, utcPhotoDayEnd(timestamp));
  }

  return Number.isFinite(first) ? [first, last] : null;
}

export function wholeUtcDayRange(range: readonly [number, number]): [number, number] {
  const first = Math.min(range[0], range[1]);
  const last = Math.max(range[0], range[1]);
  return [utcPhotoDayStart(first), utcPhotoDayEnd(last)];
}
