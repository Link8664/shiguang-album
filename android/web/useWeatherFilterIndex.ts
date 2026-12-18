import { useEffect, useState } from 'react';
import type { Photo } from '../../src/data.ts';
import type { TrailWeatherKind } from './TrailMapContext.ts';
import { readCachedPhotoWeather } from './usePhotoWeather';

const emptyIndex = new Map<string, TrailWeatherKind>();

type Result = {
  path: string;
  photos: readonly Photo[];
  cacheRevision: number;
  refresh: number;
  index: ReadonlyMap<string, TrailWeatherKind>;
  error?: string;
};

export default function useWeatherFilterIndex(path: string, photos: readonly Photo[], enabled: boolean, cacheRevision: number) {
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result>();
  const current = result?.path === path && result?.cacheRevision === cacheRevision ? result : undefined;
  const fresh = current?.photos === photos && current.refresh === refresh;

  useEffect(() => {
    if (!enabled || !photos.length || fresh) return;
    const controller = new AbortController();
    const request = { path, photos, cacheRevision, refresh };
    const timer = window.setTimeout(() => {
      void readCachedPhotoWeather(path, photos, controller.signal, true).then(weather => {
        if (controller.signal.aborted) return;
        const index = new Map([...weather].map(([id, reading]) => [id, reading.kind]));
        setResult({ ...request, index });
      }, () => {
        if (controller.signal.aborted) return;
        setResult(previous => ({ ...request, index: previous?.path === path && previous.cacheRevision === cacheRevision
          ? previous.index : emptyIndex, error: '暂时无法读取天气记录' }));
      });
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, photos, enabled, cacheRevision, refresh, fresh]);

  return { index: current?.index ?? emptyIndex, pending: enabled && Boolean(photos.length) && !fresh,
    error: fresh ? current?.error : undefined, retry: () => setRefresh(value => value + 1) };
}
