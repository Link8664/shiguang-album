import type { Photo } from '../../src/data.ts';
import { haversineKm } from '../../src/lib/photos.ts';

type Anchor = { time: number; lat: number; lng: number };
const MINUTE = 60_000;

function nearby(anchors: readonly Anchor[], time: number) {
  let low = 0, high = anchors.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (anchors[mid].time < time) low = mid + 1;
    else high = mid;
  }
  const before = anchors[low - 1], after = anchors[low];
  return {
    before, after,
    beforeGap: before ? time - before.time : Infinity,
    afterGap: after ? after.time - time : Infinity,
  };
}

/** Looks for measured locations on the same outing. Estimated locations never become anchors. */
export function estimatePhotoLocations(photos: readonly Photo[]): Map<string, Photo> {
  const groups = new Map<string, Anchor[]>();
  const all: Anchor[] = [];
  for (const photo of photos) {
    const { capturedAtMs, captureGroup, lat, lng } = photo;
    if (photo.source !== 'local' || photo.positionEstimated || photo.metadataPending
      || photo.gpsStatus === 'denied' || photo.gpsStatus === 'error'
      || !Number.isFinite(capturedAtMs) || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const anchor = { time: capturedAtMs!, lat: lat!, lng: lng! };
    all.push(anchor);
    if (!captureGroup) continue;
    const group = groups.get(captureGroup);
    if (group) group.push(anchor);
    else groups.set(captureGroup, [anchor]);
  }
  const byTime = (first: Anchor, second: Anchor) => first.time - second.time;
  all.sort(byTime);
  for (const group of groups.values()) group.sort(byTime);
  const result = new Map<string, Photo>();
  for (const photo of photos) {
    if (photo.source !== 'local' || photo.gpsStatus !== 'no-gps' || photo.metadataPending || photo.positionEstimated) continue;
    const time = photo.capturedAtMs ?? photo.indexedAtMs;
    if (time === undefined || !Number.isFinite(time)) continue;
    const approximateTime = photo.capturedAtMs === undefined;
    const group = photo.captureGroup ? groups.get(photo.captureGroup) : undefined;
    const local = group ? nearby(group, time) : undefined;
    const closeEnough = (gap: number, minutes: number) => gap <= minutes * MINUTE;
    let chosen: Anchor | undefined;
    if (local) {
      const { before, after, beforeGap, afterGap } = local;
      const limit = approximateTime ? 10 : 40;
      if (before && after && closeEnough(Math.max(beforeGap, afterGap), limit)
        && haversineKm(before.lat, before.lng, after.lat, after.lng) > (approximateTime ? 1 : 2)) continue;
      const bracketed = before && after && closeEnough(Math.max(beforeGap, afterGap), limit);
      if (bracketed || closeEnough(Math.min(beforeGap, afterGap), approximateTime ? 3 : 12)) {
        chosen = beforeGap <= afterGap ? before : after;
      }
    }
    if (!chosen) {
      const { before, after, beforeGap, afterGap } = nearby(all, time);
      if (before && after && closeEnough(Math.max(beforeGap, afterGap), approximateTime ? 5 : 12)
        && haversineKm(before.lat, before.lng, after.lat, after.lng) <= .8) {
        chosen = beforeGap <= afterGap ? before : after;
      } else if (!approximateTime && Math.min(beforeGap, afterGap) <= 45_000
        && (!before || !after || !closeEnough(Math.max(beforeGap, afterGap), 12))) {
        chosen = beforeGap <= afterGap ? before : after;
      }
    }
    if (chosen) result.set(photo.id, { ...photo, lat: chosen.lat, lng: chosen.lng, positionEstimated: true,
      location: `${chosen.lat.toFixed(3)}°, ${chosen.lng.toFixed(3)}°` });
  }
  return result;
}
