import type { Photo } from '../../src/data';

/** The gallery stores the camera's wall time in UTC fields. */
export function captureDay(photo: Photo): string | undefined {
  if (photo.timeSource === 'file' || !Number.isFinite(Date.parse(photo.takenAt))) return undefined;
  return photo.takenAt.slice(0, 10);
}
