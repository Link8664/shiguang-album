import type { Photo } from '../data.ts';

export type PhotoFilter = {
  albumId?: string;
  start?: number;
  end?: number;
  near?: {
    lat: number;
    lng: number;
    radiusKm: number;
  };
};

export type MonthBucket = {
  key: string;
  label: string;
  start: number;
  end: number;
  count: number;
};

function isValidCoordinate(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  if (!isValidCoordinate(lat1, lng1) || !isValidCoordinate(lat2, lng2)) {
    return Number.POSITIVE_INFINITY;
  }

  const earthRadiusKm = 6371.0088;
  const latitudeDelta = toRadians(lat2 - lat1);
  const longitudeDelta = toRadians(lng2 - lng1);
  const firstLatitude = toRadians(lat1);
  const secondLatitude = toRadians(lat2);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) * Math.cos(secondLatitude) * Math.sin(longitudeDelta / 2) ** 2;

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function filterPhotos(photos: Photo[], filter: PhotoFilter = {}): Photo[] {
  const { albumId, start, end, near } = filter;
  const hasStart = start !== undefined && Number.isFinite(start);
  const hasEnd = end !== undefined && Number.isFinite(end);
  const validNear =
    near !== undefined &&
    isValidCoordinate(near.lat, near.lng) &&
    Number.isFinite(near.radiusKm) &&
    near.radiusKm >= 0;

  if (near !== undefined && !validNear) {
    return [];
  }

  return photos.filter((photo) => {
    if (albumId !== undefined && photo.albumId !== albumId) {
      return false;
    }

    const takenAt = Date.parse(photo.takenAt);
    if ((hasStart || hasEnd) && !Number.isFinite(takenAt)) {
      return false;
    }
    if (hasStart && takenAt < (start as number)) {
      return false;
    }
    if (hasEnd && takenAt > (end as number)) {
      return false;
    }

    if (near !== undefined) {
      if (photo.lat === undefined || photo.lng === undefined || !isValidCoordinate(photo.lat, photo.lng)) {
        return false;
      }
      return haversineKm(near.lat, near.lng, photo.lat, photo.lng) <= near.radiusKm;
    }

    return true;
  });
}

export function getDateExtent(photos: Photo[]): [number, number] {
  let start = Infinity;
  let end = -Infinity;
  for (const photo of photos) {
    const timestamp = Date.parse(photo.takenAt);
    if (!Number.isFinite(timestamp)) continue;
    start = Math.min(start, timestamp);
    end = Math.max(end, timestamp);
  }
  return start === Infinity ? [0, 0] : [start, end];
}

export function getMonthBuckets(
  photos: Photo[],
  requestedStart?: number,
  requestedEnd?: number,
): MonthBucket[] {
  const [extentStart, extentEnd] = getDateExtent(photos);
  const hasRequestedStart = requestedStart !== undefined && Number.isFinite(requestedStart);
  const hasRequestedEnd = requestedEnd !== undefined && Number.isFinite(requestedEnd);
  const hasValidPhotoDate = extentStart !== 0 || extentEnd !== 0;

  if (!hasValidPhotoDate && (!hasRequestedStart || !hasRequestedEnd)) {
    return [];
  }

  const start = hasRequestedStart ? requestedStart : extentStart;
  const end = hasRequestedEnd ? requestedEnd : extentEnd;

  if (start === undefined || end === undefined || !Number.isFinite(start) || !Number.isFinite(end) || start > end) {
    return [];
  }

  const first = new Date(start);
  const last = new Date(end);
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) {
    return [];
  }

  const buckets: MonthBucket[] = [];
  // Index once instead of rescanning the entire album for every month.
  const monthCounts = new Map<number, number>();
  for (const photo of photos) {
    const date = new Date(photo.takenAt);
    if (!Number.isFinite(date.getTime())) continue;
    const monthIndex = date.getUTCFullYear() * 12 + date.getUTCMonth();
    monthCounts.set(monthIndex, (monthCounts.get(monthIndex) ?? 0) + 1);
  }
  let year = first.getUTCFullYear();
  let month = first.getUTCMonth();
  const lastYear = last.getUTCFullYear();
  const lastMonth = last.getUTCMonth();

  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    const bucketStart = Date.UTC(year, month, 1);
    const bucketEnd = Date.UTC(year, month + 1, 1) - 1;
    const key = `${year}-${String(month + 1).padStart(2, '0')}`;
    const count = monthCounts.get(year * 12 + month) ?? 0;

    buckets.push({
      key,
      label: `${year}年${month + 1}月`,
      start: bucketStart,
      end: bucketEnd,
      count,
    });

    month += 1;
    if (month === 12) {
      month = 0;
      year += 1;
    }
  }

  return buckets;
}

export function formatPhotoDate(photo: Photo): string {
  const date = new Date(photo.takenAt);
  if (Number.isNaN(date.getTime())) {
    return '日期未知';
  }

  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}
