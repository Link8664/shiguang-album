import type { Photo } from '../../src/data';
export type Viewport = { north: number; south: number; east: number; west: number };

export function inViewport(photo: Pick<Photo, 'lat' | 'lng'>, bounds: Viewport): boolean {
  const { lat, lng } = photo;
  if (lat === undefined || lng === undefined || lat < bounds.south || lat > bounds.north) return false;
  const { west, east } = bounds;
  if (east - west >= 360) return true;
  const width = ((east - west) % 360 + 360) % 360;
  return ((lng - west) % 360 + 360) % 360 <= width;
}
