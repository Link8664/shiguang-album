import type { Photo } from '../../src/data';
import { haversineKm } from '../../src/lib/photos.ts';
import { wholePhotoDays } from './photoDates.ts';
import type { PlaybackCameraFrame } from './playbackCamera.ts';

export type TrailStop = { photo: Photo; lat: number; lng: number; time: number; startsSegment: boolean };
export type TrailFrame = { points: [number, number][]; step: number } & Partial<PlaybackCameraFrame>;

const LOCAL_LINK_KM = 15;
const REGIONAL_LINK_KM = 50;
const REGIONAL_LINK_MS = 12 * 60 * 60 * 1000;

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = typeof PLAYBACK_SPEEDS[number];

export function readPlaybackSpeed(value: string | null): PlaybackSpeed {
  return PLAYBACK_SPEEDS.find(speed => String(speed) === value) ?? 1;
}

export function playbackInterval(photoCount: number, speed: PlaybackSpeed) {
  const base = photoCount >= 300 ? 300 : photoCount >= 60 ? 420 : 760;
  return Math.round(base / speed);
}

export function playbackDates(
  selected: [number, number] | null,
  album: readonly Photo[],
): [number, number] | null {
  return selected ?? wholePhotoDays(album);
}

export function photoTrail(photos: readonly Photo[]): TrailStop[] {
  const ordered: TrailStop[] = [];
  for (const photo of photos) {
    const { lat, lng } = photo;
    const indexed = Number.isFinite(photo.capturedAtMs) ? photo.capturedAtMs : photo.indexedAtMs;
    const time = indexed !== undefined && Number.isFinite(indexed) ? indexed : Date.parse(photo.takenAt);
    if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng) ||
        Math.abs(lat) > 90 || Math.abs(lng) > 180 || !Number.isFinite(time)) continue;
    ordered.push({ photo, lat, lng, time, startsSegment: false });
  }
  ordered.sort((first, second) => first.time - second.time);
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1], stop = ordered[index];
    const distance = haversineKm(stop.lat, stop.lng, previous.lat, previous.lng);
    // Close sites form a continuous local sequence even when photos were
    // taken several hours apart. Long jumps between areas stay separated.
    stop.startsSegment = distance > REGIONAL_LINK_KM
      || (distance > LOCAL_LINK_KM && stop.time - previous.time > REGIONAL_LINK_MS);
  }
  return ordered;
}

export function trailBreaks(stops: TrailStop[]): number[] {
  return stops.flatMap((stop, index) => index > 0 && stop.startsSegment ? [index] : []);
}

export function trailPoints(stops: TrailStop[]): TrailFrame['points'] {
  const points: TrailFrame['points'] = [];
  for (const stop of stops) {
    const previous = points.at(-1);
    const longitude = previous ? stop.lng + 360 * Math.round((previous[1] - stop.lng) / 360) : stop.lng;
    points.push([stop.lat, longitude]);
  }
  return points;
}

export function nativeTrailExtent(points: readonly [number, number][]) {
  let south = Infinity, west = Infinity, north = -Infinity, east = -Infinity;
  for (const [lat, lng] of points) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
  }
  const normalize = (lng: number) => ((lng + 180) % 360 + 360) % 360 - 180;
  if (east - west >= 360) return { south, north, west: -180, east: 180 };
  return { south, north, west: normalize(west), east: normalize(east) };
}
