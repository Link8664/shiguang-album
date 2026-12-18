import type { Photo } from '../../src/data.ts';
import type { TrailWeatherKind } from './TrailMapContext.ts';

export const WEATHER_FILTER_LABELS = {
  sun: '晴朗', cloud: '多云或阴', rain: '雨', snow: '雪', fog: '雾', storm: '雷雨', none: '暂无天气',
} satisfies Record<TrailWeatherKind, string>;

export function weatherKindForPhoto(index: ReadonlyMap<string, TrailWeatherKind>, photo: Pick<Photo, 'id'>): TrailWeatherKind {
  return index.get(photo.id) ?? 'none';
}

export function filterPhotosByWeather<T extends Pick<Photo, 'id'>>(photos: T[],
  index: ReadonlyMap<string, TrailWeatherKind>, kinds: readonly TrailWeatherKind[]): T[] {
  if (!kinds.length) return photos;
  const selected = new Set(kinds);
  return photos.filter(photo => selected.has(weatherKindForPhoto(index, photo)));
}
