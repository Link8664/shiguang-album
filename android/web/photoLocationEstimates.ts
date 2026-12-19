import type { Photo } from '../../src/data.ts';
import { haversineKm } from '../../src/lib/photos.ts';

export type LocationReference = { time: number; lat: number; lng: number; sameAlbum?: boolean };
const MINUTE = 60_000;
const byTime = (first: LocationReference, second: LocationReference) => first.time - second.time;

function nearby(anchors: readonly LocationReference[], time: number) {
  let low = 0, high = anchors.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (anchors[mid].time < time) low = mid + 1;
    else high = mid;
  }
  const before = anchors[low - 1], after = anchors[low];
  const beforeGap = before ? time - before.time : Infinity;
  const afterGap = after ? after.time - time : Infinity;
  return {
    before, after, near: Math.min(beforeGap, afterGap), far: Math.max(beforeGap, afterGap),
    nearest: beforeGap <= afterGap ? before : after,
  };
}

function estimate(photo: Photo, local: readonly LocationReference[], all: readonly LocationReference[]) {
  const time = photo.capturedAtMs ?? photo.indexedAtMs;
  if (time === undefined || !Number.isFinite(time) || photo.metadataPending || photo.positionEstimated
    || photo.source !== 'local' || (photo.gpsStatus !== 'no-gps' && photo.gpsStatus !== 'error')) return undefined;
  const fileTime = photo.capturedAtMs === undefined;
  let anchor: LocationReference | undefined;
  if (local.length) {
    const bracket = nearby(local, time);
    const isBracketed = bracket.before && bracket.after && bracket.far <= (fileTime ? 35 : 80) * MINUTE;
    if (isBracketed && haversineKm(bracket.before!.lat, bracket.before!.lng, bracket.after!.lat, bracket.after!.lng) > (fileTime ? 1.5 : 3)) return undefined;
    if (isBracketed || bracket.near <= (fileTime ? 12 : 35) * MINUTE) anchor = bracket.nearest;
  }
  if (!anchor) {
    const bracket = nearby(all, time);
    const isBracketed = bracket.before && bracket.after && bracket.far <= (fileTime ? 25 : 50) * MINUTE;
    if (isBracketed) {
      const distance = haversineKm(bracket.before!.lat, bracket.before!.lng, bracket.after!.lat, bracket.after!.lng);
      if (distance > 1.2) return undefined;
      anchor = bracket.nearest;
    } else if (bracket.near <= (fileTime ? 8 : 15) * MINUTE) anchor = bracket.nearest;
  }
  return anchor && { ...photo, lat: anchor.lat, lng: anchor.lng, positionEstimated: true,
    location: `${anchor.lat.toFixed(3)}°, ${anchor.lng.toFixed(3)}°` };
}

function isReference(anchor: LocationReference) {
  return Number.isFinite(anchor.time) && Number.isFinite(anchor.lat) && Math.abs(anchor.lat) <= 90
    && Number.isFinite(anchor.lng) && Math.abs(anchor.lng) <= 180;
}

export function estimateFromReferences(photo: Photo, references: readonly LocationReference[]) {
  const measured = references.filter(isReference).sort(byTime);
  return estimate(photo, measured.filter(anchor => anchor.sameAlbum), measured);
}

/** Indexes measured locations once per album revision. Estimates never become anchors. */
export function estimatePhotoLocations(photos: readonly Photo[]): Map<string, Photo> {
  const groups = new Map<string, LocationReference[]>();
  const all: LocationReference[] = [];
  for (const photo of photos) {
    const { capturedAtMs, captureGroup, lat, lng } = photo;
    if (photo.source !== 'local' || photo.positionEstimated || photo.metadataPending
      || photo.gpsStatus === 'denied' || photo.gpsStatus === 'error'
      || capturedAtMs === undefined || lat === undefined || lng === undefined) continue;
    const anchor = { time: capturedAtMs, lat, lng };
    if (!isReference(anchor)) continue;
    all.push(anchor);
    if (!captureGroup) continue;
    const group = groups.get(captureGroup);
    if (group) group.push(anchor);
    else groups.set(captureGroup, [anchor]);
  }
  all.sort(byTime);
  for (const group of groups.values()) group.sort(byTime);
  const result = new Map<string, Photo>();
  for (const photo of photos) {
    const inferred = estimate(photo, (photo.captureGroup ? groups.get(photo.captureGroup) : undefined) ?? [], all);
    if (inferred) result.set(photo.id, inferred);
  }
  return result;
}
