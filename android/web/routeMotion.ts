import { routeDistanceMeters, type TripEdge } from './roadRoutes.ts';

export const ROAD_MOVE_LIMITS = [500, 1000, 1500, 2000, 3000, 5000] as const;

export function readRoadMoveLimit(value: string | null): number {
  const parsed = value === null ? Number.NaN : Number(value);
  return ROAD_MOVE_LIMITS.includes(parsed as (typeof ROAD_MOVE_LIMITS)[number]) ? parsed : 1000;
}

/**
 * Converts actual road length into animation time at 2.5 metres/ms at 1x.
 * Photo lines and city-transfer arcs continue to use their existing playback.
 */
export function roadMotionDuration(
  edge: TripEdge | undefined,
  playbackSpeed: number,
  maxMs: number,
): number {
  if (edge?.kind !== 'road') return 0;
  const exact = Number.isFinite(edge.distanceMeters) && edge.distanceMeters! > 0
    ? edge.distanceMeters! : undefined;
  const distance = exact ?? routeDistanceMeters(edge.points);
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  const speed = Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1;
  const limit = readRoadMoveLimit(String(maxMs));
  return Math.min(limit, Math.max(60, Math.round(distance / (2.5 * speed))));
}
