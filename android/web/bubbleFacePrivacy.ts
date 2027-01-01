import { createContext, useEffect, useState } from 'react';
import type { FacePrivacyManual, FacePrivacyRecord, FacePrivacyStats, PrivacyCover } from './privacyCover.ts';

export type BubbleFacePrivacyConfig = {
  enabled: boolean;
  cover: PrivacyCover;
  path: string;
};

export const BubbleFacePrivacyContext = createContext<BubbleFacePrivacyConfig | undefined>(undefined);

const memoryCache = new Map<string, FacePrivacyRecord>();
const inflight = new Map<string, Promise<FacePrivacyRecord>>();
const listeners = new Set<() => void>();
let nativeSupported: boolean | null = null;
let cacheEpoch = 0;

function notifyListeners() {
  for (const listener of listeners) listener();
}

export function subscribeFacePrivacy(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function unknownRecord(photoId: string): FacePrivacyRecord {
  return { id: photoId, masked: false, detected: null, manual: 'auto', source: 'unknown' };
}

function parseRecord(photoId: string, raw: unknown): FacePrivacyRecord {
  if (!raw || typeof raw !== 'object') return unknownRecord(photoId);
  const obj = raw as Record<string, unknown>;
  const manual: FacePrivacyManual = obj.manual === 'mask' || obj.manual === 'show' ? obj.manual : 'auto';
  const detected = typeof obj.detected === 'boolean' ? obj.detected : null;
  const masked = typeof obj.masked === 'boolean'
    ? obj.masked
    : manual === 'mask' ? true : manual === 'show' ? false : detected === true;
  const source = obj.source === 'manual-mask' || obj.source === 'manual-show'
    || obj.source === 'auto-face' || obj.source === 'auto-clear'
    ? obj.source
    : manual === 'mask' ? 'manual-mask' : manual === 'show' ? 'manual-show'
      : detected === true ? 'auto-face' : detected === false ? 'auto-clear' : 'unknown';
  return { id: photoId, masked, detected, manual, source };
}

function parseStats(raw: unknown): FacePrivacyStats {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const n = (key: string) => typeof obj[key] === 'number' && Number.isFinite(obj[key]) ? Math.max(0, Math.floor(obj[key] as number)) : 0;
  const manualMaskCount = n('manualMaskCount');
  const manualShowCount = n('manualShowCount');
  return {
    totalCached: n('totalCached'),
    autoFaceCount: n('autoFaceCount'),
    autoClearCount: n('autoClearCount'),
    manualMaskCount,
    manualShowCount,
    manualCount: n('manualCount') || (manualMaskCount + manualShowCount),
  };
}

export function getCachedPhotoFace(photoId: string): FacePrivacyRecord | undefined {
  return memoryCache.get(photoId);
}

export function isFacePrivacyNativeSupported(): boolean {
  return nativeSupported !== false;
}

export async function fetchPhotoFaceStatus(
  path: string,
  photoId: string,
  options?: { scan?: boolean; force?: boolean },
): Promise<FacePrivacyRecord> {
  if (!path || !photoId || nativeSupported === false) return unknownRecord(photoId);
  const scan = options?.scan !== false;
  if (!options?.force) {
    const cached = memoryCache.get(photoId);
    if (cached && (!scan || cached.detected !== null || cached.manual !== 'auto')) {
      return cached;
    }
  }
  const key = `${photoId}:${scan ? '1' : '0'}`;
  const pending = inflight.get(key);
  if (pending) return pending;

  const epoch = cacheEpoch;
  const url = `${path}photo-face/${encodeURIComponent(photoId)}${scan ? '' : '?scan=0'}`;
  const task = fetch(url, { cache: 'no-store' })
    .then(async response => {
      if (response.status === 404) {
        nativeSupported = false;
        return unknownRecord(photoId);
      }
      if (!response.ok) return unknownRecord(photoId);
      nativeSupported = true;
      const record = parseRecord(photoId, await response.json());
      if (epoch === cacheEpoch && (record.detected !== null || record.manual !== 'auto')) {
        memoryCache.set(photoId, record);
        notifyListeners();
      }
      return record;
    })
    .catch(() => unknownRecord(photoId))
    .finally(() => { inflight.delete(key); });

  inflight.set(key, task);
  return task;
}

export async function setPhotoFaceOverride(
  path: string,
  photoId: string,
  mode: FacePrivacyManual,
): Promise<FacePrivacyRecord | null> {
  if (!path || !photoId || nativeSupported === false) return null;
  try {
    const url = `${path}photo-face-set/${encodeURIComponent(photoId)}/${mode}`;
    const response = await fetch(url, { cache: 'no-store' });
    if (response.status === 404) {
      nativeSupported = false;
      return null;
    }
    if (!response.ok) return null;
    nativeSupported = true;
    const record = parseRecord(photoId, await response.json());
    memoryCache.set(photoId, record);
    notifyListeners();
    return record;
  } catch {
    return null;
  }
}

export async function fetchFaceCacheStats(path: string): Promise<FacePrivacyStats | null> {
  if (!path || nativeSupported === false) return null;
  try {
    const response = await fetch(`${path}photo-face-stats`, { cache: 'no-store' });
    if (response.status === 404) {
      nativeSupported = false;
      return null;
    }
    if (!response.ok) return null;
    nativeSupported = true;
    return parseStats(await response.json());
  } catch {
    return null;
  }
}

export async function clearFaceCache(path: string, keepManual: boolean): Promise<FacePrivacyStats | null> {
  if (!path || nativeSupported === false) return null;
  try {
    const response = await fetch(`${path}photo-face-clear?keepManual=${keepManual ? '1' : '0'}`, { cache: 'no-store' });
    if (response.status === 404) {
      nativeSupported = false;
      return null;
    }
    if (!response.ok) return null;
    nativeSupported = true;
    cacheEpoch++;
    memoryCache.clear();
    notifyListeners();
    return parseStats(await response.json());
  } catch {
    return null;
  }
}

/**
 * React hook for offline map PhotoBubble: resolves whether a single photo bubble should be masked
 * when face-aware bubble privacy is active. Stays masked while first-time scanning runs to avoid flashing faces.
 */
export function useBubbleFaceMask(path: string | undefined, photoId: string, active: boolean): boolean {
  const [tick, setTick] = useState(0);
  const cached = active ? memoryCache.get(photoId) : undefined;

  useEffect(() => {
    if (!active) return;
    return subscribeFacePrivacy(() => setTick(value => value + 1));
  }, [active]);

  useEffect(() => {
    if (!active || !path || !photoId) return;
    const current = memoryCache.get(photoId);
    if (current && (current.manual !== 'auto' || current.detected !== null)) return;
    let alive = true;
    void fetchPhotoFaceStatus(path, photoId, { scan: true }).then(() => {
      if (alive) setTick(value => value + 1);
    });
    return () => { alive = false; };
  }, [active, path, photoId, tick]);

  if (!active || !path || nativeSupported === false) return false;
  if (!cached) return true; // Conservative mask while first-time scan runs.
  return cached.masked;
}
