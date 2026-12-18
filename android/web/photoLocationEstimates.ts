import type { Photo } from '../../src/data.ts';
import { haversineKm } from '../../src/lib/photos.ts';

type Capture = Photo & { capturedAtMs: number };
type Anchor = Capture & { lat: number; lng: number };
const MINUTE = 60_000;

function isAnchor(photo: Capture): photo is Anchor {
  return !photo.positionEstimated && Number.isFinite(photo.lat) && Number.isFinite(photo.lng);
}

/** Uses measured positions from the same physical album. Estimates never become anchors. */
export function estimatePhotoLocations(photos: readonly Photo[]): Map<string, Photo> {
  const groups = new Map<string, Capture[]>();
  for (const photo of photos) {
    if (!photo.captureGroup || photo.source !== 'local' || photo.timeSource === 'file' || !Number.isFinite(photo.capturedAtMs)
      || photo.metadataPending || photo.positionEstimated || photo.gpsStatus === 'denied' || photo.gpsStatus === 'error') continue;
    const group = groups.get(photo.captureGroup) ?? [];
    group.push(photo as Capture);
    groups.set(photo.captureGroup, group);
  }
  const result = new Map<string, Photo>();
  for (const group of groups.values()) {
    group.sort((a, b) => a.capturedAtMs - b.capturedAtMs);
    const anchors = group.filter(isAnchor);
    let next = 0;
    for (const photo of group) {
      if (photo.gpsStatus !== 'no-gps' || isAnchor(photo)) continue;
      while (next < anchors.length && anchors[next].capturedAtMs < photo.capturedAtMs) next++;
      const before = anchors[next - 1], after = anchors[next];
      const beforeGap = before ? photo.capturedAtMs - before.capturedAtMs : Infinity;
      const afterGap = after ? after.capturedAtMs - photo.capturedAtMs : Infinity;
      const closePair = before && after && Math.max(beforeGap, afterGap) <= 30 * MINUTE;
      if (closePair && haversineKm(before.lat, before.lng, after.lat, after.lng) > 2) continue;
      if (!closePair && Math.min(beforeGap, afterGap) > 3 * MINUTE) continue;
      const nearest = beforeGap <= afterGap ? before : after;
      if (nearest) result.set(photo.id, { ...photo, lat: nearest.lat, lng: nearest.lng, positionEstimated: true,
        location: `${nearest.lat.toFixed(3)}°, ${nearest.lng.toFixed(3)}°` });
    }
  }
  return result;
}
