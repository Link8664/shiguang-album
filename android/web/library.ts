import type { Photo } from '../../src/data';

export type MapProvider = 'offline' | 'apple' | 'amap' | 'google';
export type Access = { allowed: boolean; partial: boolean; location: boolean; mapConfigured?: boolean; mapEnabled?: boolean;
  mapProvider?: MapProvider; mapProviders?: MapProvider[]; amapConfigured?: boolean; googleConfigured?: boolean;
  addressConsent?: boolean; weatherEnabled?: boolean; birthdayEnabled?: boolean };
export type Album = { id: string; name: string; count: number; coverId?: string };
type Position = { id: string; status: 'gps' | 'no-gps' | 'denied' | 'error'; lat?: number; lng?: number };
type Entry = { id: string; takenAt: number; captured: boolean; assetKey?: string; captureGroup?: string;
  mediaType?: 'image' | 'video'; durationMs?: number; mimeType?: string;
  status?: Position['status']; lat?: number; lng?: number };
type Index = { items: Entry[]; total: number };

export function formatVideoDuration(durationMs?: number): string {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) return '';
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('读取相册失败');
  return response.json();
}

export function sizedPreviewUrl(url: string, maxEdge: number) {
  if (!/^\/phone\/[^/]+\/preview\/[^/?#]+$/.test(url)) return url;
  return `${url}/${Math.round(Math.max(256, Math.min(2048, maxEdge)))}`;
}

function asPhoto(path: string, item: Entry, location: boolean, tzOffsetMs: number): Photo {
  const localIso = new Date(item.takenAt - tzOffsetMs).toISOString();
  const isVideo = item.mediaType === 'video';
  const photo: Photo = {
    id: item.id, albumId: 'local', source: 'local',
    title: item.captured ? '拍摄于 ' + localIso.slice(0, 10) : (isVideo ? '本地视频' : '本地照片'),
    thumbnail: path + 'thumb/' + item.id, src: path + 'preview/' + item.id,
    mediaType: isVideo ? 'video' : 'image',
    durationMs: isVideo ? item.durationMs : undefined,
    videoSrc: isVideo ? path + 'video/' + item.id : undefined,
    takenAt: localIso, timeSource: item.captured ? 'media' : 'file',
    capturedAtMs: item.captured ? item.takenAt : undefined,
    indexedAtMs: item.takenAt,
    assetKey: item.assetKey, captureGroup: item.captureGroup,
    metadataPending: location, location: location ? '正在读取位置' : '未授权照片位置',
  };
  return location && item.status ? geotag(photo, item as Position) : photo;
}

function geotag(photo: Photo, point?: Position): Photo {
  const { lat, lng } = point ?? {};
  if (point?.status === 'gps' && lat !== undefined && lng !== undefined
      && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    return { ...photo, lat, lng, gpsStatus: 'gps', metadataPending: false, location: lat.toFixed(4) + '°, ' + lng.toFixed(4) + '°' };
  }
  return { ...photo, gpsStatus: point?.status, metadataPending: false, location: point?.status === 'no-gps' ? '照片没有定位'
    : point?.status === 'denied' ? '系统未允许读取原图位置' : '原图位置读取失败' };
}

// The complete lightweight index makes every timeline position immediately
// addressable. Images and EXIF location data remain lazy native requests.
export async function readIndex(
  path: string, album: string, location: boolean, signal: AbortSignal,
): Promise<Photo[]> {
  signal.throwIfAborted();
  const index = await read<Index>(path + 'index/' + album, signal);
  signal.throwIfAborted();
  const dayOffsetCache = new Map<number, number>();
  const items = index.items;
  const photos = new Array<Photo>(items.length);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const dayBucket = Math.floor(item.takenAt / 86_400_000);
    let tzOffsetMs = dayOffsetCache.get(dayBucket);
    if (tzOffsetMs === undefined) {
      tzOffsetMs = new Date(item.takenAt).getTimezoneOffset() * 60_000;
      dayOffsetCache.set(dayBucket, tzOffsetMs);
    }
    photos[i] = asPhoto(path, item, location, tzOffsetMs);
  }
  return photos;
}

export async function readPositions(
  path: string, album: string, offset: number, batch: Photo[], signal: AbortSignal,
): Promise<Photo[]> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('照片位置索引无效');
  if (batch.length < 1 || batch.length > 8) throw new RangeError('每次只能读取 1 到 8 张照片的位置');
  signal.throwIfAborted();
  const url = path + 'locations/' + album + '/' + offset + '/' + batch.length;
  const positions = await read<Position[]>(url, signal);
  signal.throwIfAborted();
  const byId = new Map(positions.map(point => [point.id, point]));
  return batch.map(photo => geotag(photo, byId.get(photo.id)));
}
