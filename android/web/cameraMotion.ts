export const CAMERA_SPEEDS = [0.5, 1, 1.5, 2] as const;

export type CameraSpeed = typeof CAMERA_SPEEDS[number];

export function readCameraSpeed(value: string | null): CameraSpeed {
  return CAMERA_SPEEDS.find(speed => String(speed) === value) ?? 1;
}

/**
 * Returns the requested camera travel time in milliseconds. `viewportRatio`
 * is the target's distance from the viewport centre divided by the distance
 * from the centre to the relevant viewport edge (1 means just outside).
 */
export function cameraMotionDuration(distanceKm: number, viewportRatio: number, speed: number): number {
  const safeDistance = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : 0;
  const safeRatio = Number.isFinite(viewportRatio) ? Math.max(1, viewportRatio) : 1;
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const distanceWeight = Math.log10(1 + safeDistance / 20) * 210;
  const viewportWeight = Math.log2(safeRatio) * 520;
  const normalDuration = Math.min(1900, Math.max(350, 350 + distanceWeight + viewportWeight));
  return Math.round(Math.min(4000, Math.max(175, normalDuration / safeSpeed)));
}
