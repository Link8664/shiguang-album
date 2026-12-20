import { nativeTrailExtent } from './trail.ts';
import type { TripEdge } from './roadRoutes.ts';
import type { PlaybackCameraFrame } from './playbackCamera.ts';

type Route = {
  id: number;
  tripId?: number;
  points: [number, number][];
  breaks: number[];
  edges?: readonly TripEdge[];
} & Partial<PlaybackCameraFrame>;

const CHUNK_SIZE = 128;
export const MAX_TRAIL_CHUNK_SIZE = 512;
// mapCommand base64url-encodes the JSON. Leave room for instance/sequence and
// the URL itself instead of relying on the photo count to bound a frame.
const MAX_TRAIL_CHUNK_JSON_BYTES = 22_000;
const MAX_EDGE_POINTS = 256;
const wrap = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

function compactEdgePoints(points: TripEdge['points']) {
  if (points.length <= MAX_EDGE_POINTS) return points;
  const result: TripEdge['points'][number][] = [];
  for (let index = 0; index < MAX_EDGE_POINTS; index += 1) {
    result.push(points[Math.round(index * (points.length - 1) / (MAX_EDGE_POINTS - 1))]);
  }
  return result;
}

function chunkEdges(route: Route, start: number, end: number) {
  if (!route.edges) return undefined;
  const edges = route.edges
    .filter(edge => edge.index >= start && edge.index < end)
    .map(edge => ({
      index: edge.index,
      kind: edge.kind,
      points: compactEdgePoints(edge.points).map(([lat, lng]) =>
        [Math.round(lat * 1e5) / 1e5, Math.round(wrap(lng) * 1e5) / 1e5]),
      ...(Number.isFinite(edge.distanceMeters) && edge.distanceMeters! > 0
        ? { distanceMeters: Math.round(edge.distanceMeters!) } : {}),
      ...(edge.kind === 'transfer' && edge.emoji ? { emoji: edge.emoji.slice(0, 24) } : {}),
    }));
  return edges;
}

function jsonBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/** Route geometry is sent once in small, ordered local requests. Each frame has its own photo. */
export function trailChunk(route: Route, start: number, size = CHUNK_SIZE) {
  const maximumEnd = Math.min(route.points.length, start + Math.max(1, Math.min(MAX_TRAIL_CHUNK_SIZE, size)));
  const build = (end: number) => {
    const points = route.points.slice(start, end).map(([lat, lng]) =>
      [Math.round(lat * 1e6) / 1e6, Math.round(wrap(lng) * 1e6) / 1e6]);
    // The break list is sorted, and only the boundaries in this chunk are needed.
    let low = 0, high = route.breaks.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (route.breaks[middle] < start) low = middle + 1;
      else high = middle;
    }
    const breaks: number[] = [];
    for (let index = low; index < route.breaks.length && route.breaks[index] < end; index++) {
      breaks.push(route.breaks[index]);
    }
    const edges = chunkEdges(route, start, end);
    return { type: 'trail', route: route.id, ...(route.tripId !== undefined ? { tripId: route.tripId } : {}), prepare: true, start, points, breaks,
      ...(edges ? { edges } : {}), total: route.points.length,
      ...(start === 0 ? { reset: true, extent: nativeTrailExtent(route.points),
        ...(route.cameraSpanMeters !== undefined && route.cameraScene !== undefined
          ? { cameraSpanMeters: route.cameraSpanMeters, cameraScene: route.cameraScene } : {}) } : {}) };
  };
  let end = maximumEnd;
  let chunk = build(end);
  while (end > start + 1 && jsonBytes(chunk) > MAX_TRAIL_CHUNK_JSON_BYTES) {
    end = start + Math.max(1, Math.floor((end - start) / 2));
    chunk = build(end);
  }
  return chunk;
}
