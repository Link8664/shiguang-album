import { useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../../src/data';
import { read } from './library';
import type { WeatherTarget } from './photoContext';
import { contextWeatherTarget, uniqueWeatherTargets, weatherDisplay, type WeatherResult } from './weatherDisplay';

const BATCH_SIZE = 32;
const REFRESH_INTERVAL = 6 * 60 * 60 * 1000;
const MAX_VIEW_CACHE = 160;

type Session = {
  scope: string;
  entries: Map<string, WeatherResult>;
  queued: Set<string>;
  unavailable: Map<string, string>;
};

const encode = (value: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function requestWeather(path: string, targets: readonly WeatherTarget[], urgent: boolean, signal: AbortSignal, cacheOnly = false) {
  const items = targets.map(({ key, photoId, zone }) => ({ key, photoId, zone }));
  return read<WeatherResult[]>(path + 'weather-request/' + encode({ items, urgent, cacheOnly }), signal);
}

/** Reads weather already on the phone without scheduling network lookups. */
export async function readCachedPhotoWeather(path: string, photos: readonly Photo[], signal: AbortSignal, strict = false) {
  const targets = uniqueWeatherTargets(photos);
  const cached = new Map<string, WeatherResult>();
  for (let start = 0; start < targets.length; start += BATCH_SIZE) {
    signal.throwIfAborted();
    try {
      const rows = await requestWeather(path, targets.slice(start, start + BATCH_SIZE), false, signal, true);
      for (const row of rows) if (row.status === 'ready') cached.set(row.key, row);
    } catch (error) {
      signal.throwIfAborted();
      if (strict) throw error;
      break;
    }
  }
  const result = new Map<string, NonNullable<ReturnType<typeof weatherDisplay>>>();
  for (const photo of photos) {
    const target = contextWeatherTarget(photo);
    const display = target && weatherDisplay(target, cached.get(target.key));
    if (display) result.set(photo.id, display);
  }
  return result;
}

function needsWeather(row: WeatherResult | undefined, now: number, target: WeatherTarget, session: Session) {
  if (!row || row.status === 'pending') return true;
  if (row.status === 'unavailable') return session.unavailable.get(target.key) !== target.photoId;
  if (row.retryAt && row.retryAt > now) return false;
  return row.status === 'error' || row.stale === true || Boolean(row.weather?.provisional && row.weather.fetchedAt + REFRESH_INTERVAL <= now);
}

function sameResult(previous: WeatherResult | undefined, next: WeatherResult) {
  return previous?.status === next.status && previous.retryAt === next.retryAt && previous.stale === next.stale
    && previous.weather?.fetchedAt === next.weather?.fetchedAt;
}

/** Native persistence owns the queue and all network I/O. This view cache is only for visible/nearby photos. */
export function usePhotoWeather(path: string, enabled: boolean, active: boolean,
  urgentPhotos: readonly Photo[], backgroundPhotos: readonly Photo[]) {
  const scope = enabled ? path : '';
  const ref = useRef<Session>({ scope, entries: new Map(), queued: new Set(), unavailable: new Map() });
  if (ref.current.scope !== scope) ref.current = { scope, entries: new Map(), queued: new Set(), unavailable: new Map() };
  const session = ref.current;
  const [revision, publish] = useState(0);
  const urgent = useMemo(() => enabled ? uniqueWeatherTargets(urgentPhotos, 12) : [], [enabled, urgentPhotos]);
  const urgentRef = useRef(urgent);
  urgentRef.current = urgent;
  // The key remains stable while many photos at the same location/day are replayed.
  const urgentSignature = urgent.map(target => session.entries.get(target.key)?.status === 'unavailable'
    ? `${target.key}@${target.photoId}` : target.key).join('|');
  const background = useMemo(() => enabled ? uniqueWeatherTargets(backgroundPhotos) : [], [enabled, backgroundPhotos]);

  useEffect(() => {
    if (!enabled || !active || !urgentSignature) return;
    const controller = new AbortController();
    let timer = 0;
    let pendingDelay = 1500;
    const update = async () => {
      const targets = urgentRef.current;
      const now = Date.now();
      const pending = targets.filter(target => needsWeather(session.entries.get(target.key), now, target, session));
      let changed = false;
      if (pending.length) {
        try {
          const rows = await requestWeather(path, pending, true, controller.signal);
          if (controller.signal.aborted || ref.current !== session) return;
          const byKey = new Map(rows.map(row => [row.key, row]));
          for (const target of pending) {
            const next = byKey.get(target.key) ?? { key: target.key, status: 'unavailable' as const };
            if (next.status === 'unavailable') session.unavailable.set(target.key, target.photoId);
            else session.unavailable.delete(target.key);
            if (!sameResult(session.entries.get(target.key), next)) {
              session.entries.delete(target.key);
              session.entries.set(target.key, next);
              changed = true;
            }
            if (byKey.has(target.key)) session.queued.add(target.key);
          }
        } catch {
          if (controller.signal.aborted || ref.current !== session) return;
          for (const target of pending) {
            const old = session.entries.get(target.key);
            if (old?.status === 'ready') continue;
            session.entries.set(target.key, { key: target.key, status: 'error', retryAt: Date.now() + 15_000 });
            changed = true;
          }
        }
      }
      if (changed) {
        pendingDelay = 1500;
        for (const key of session.entries.keys()) {
          if (session.entries.size <= MAX_VIEW_CACHE) break;
          if (!urgentRef.current.some(target => target.key === key)) session.entries.delete(key);
        }
        publish(value => value + 1);
      }
      if (controller.signal.aborted) return;
      const wait = targets.reduce((delay, target) => {
        const row = session.entries.get(target.key);
        if (row?.status === 'unavailable') return delay;
        if (row?.retryAt && row.retryAt > Date.now()) return row.retryAt > Number.MAX_SAFE_INTEGER ? delay : Math.min(delay, Math.max(1000, row.retryAt - Date.now()));
        if (!row || row.status === 'pending') return Math.min(delay, pendingDelay);
        if (row.status === 'error' || row.stale) return Math.min(delay, 10_000);
        if (row.weather?.provisional) return Math.min(delay, Math.max(1000, row.weather.fetchedAt + REFRESH_INTERVAL - Date.now()));
        return delay;
      }, Infinity);
      pendingDelay = Math.min(12_000, pendingDelay * 2);
      if (Number.isFinite(wait)) timer = window.setTimeout(update, Math.min(wait, 2_147_000_000));
    };
    void update();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [enabled, active, path, session, urgentSignature]);

  useEffect(() => {
    if (!enabled || !active || !background.length) return;
    const controller = new AbortController();
    let timer = 0;
    let cursor = 0;
    const batch = async () => {
      const items: WeatherTarget[] = [];
      while (cursor < background.length && items.length < BATCH_SIZE) {
        const candidate = background[cursor++];
        if (!session.queued.has(candidate.key) && session.unavailable.get(candidate.key) !== candidate.photoId) items.push(candidate);
      }
      if (!items.length) return;
      let delay = 80;
      try {
        const rows = await requestWeather(path, items, false, controller.signal);
        if (controller.signal.aborted || ref.current !== session) return;
        const received = new Set(rows.map(row => row.key));
        for (const target of items) {
          if (received.has(target.key)) session.queued.add(target.key);
          else session.unavailable.set(target.key, target.photoId);
        }
      } catch {
        if (controller.signal.aborted || ref.current !== session) return;
        cursor = 0;
        delay = 5000;
      }
      if (cursor < background.length && !controller.signal.aborted) timer = window.setTimeout(batch, delay);
    };
    void batch();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [enabled, active, path, session, background]);

  const stateFor = (photo: Photo | undefined) => {
    const target = enabled && photo ? contextWeatherTarget(photo) : undefined;
    const row = target && session.entries.get(target.key);
    return { target, row, display: weatherDisplay(target, row) };
  };
  return { stateFor, revision };
}
