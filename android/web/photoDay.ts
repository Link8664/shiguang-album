import type { Photo } from '../../src/data';

/** The gallery stores the camera's wall time in UTC fields. */
export function captureDay(photo: Photo): string | undefined {
  if (photo.timeSource === 'file' || !Number.isFinite(Date.parse(photo.takenAt))) return undefined;
  return photo.takenAt.slice(0, 10);
}

export function randomPhotos(photos: readonly Photo[], count = 3): Photo[] {
  const byDay = new Map<string, Photo[]>();
  for (const photo of photos) {
    const day = captureDay(photo);
    if (!day) continue;
    const group = byDay.get(day);
    if (group) group.push(photo);
    else byDay.set(day, [photo]);
  }
  const days = [...byDay.values()];
  const picked: Photo[] = [];
  while (days.length && picked.length < count) {
    const [group] = days.splice(Math.floor(Math.random() * days.length), 1);
    picked.push(group[Math.floor(Math.random() * group.length)]);
  }
  const pickedIds = new Set(picked.map(photo => photo.id));
  const remaining = photos.length && picked.length < count ? photos.filter(photo => !pickedIds.has(photo.id)) : [];
  while (remaining.length && picked.length < count) {
    picked.push(...remaining.splice(Math.floor(Math.random() * remaining.length), 1));
  }
  return picked;
}
