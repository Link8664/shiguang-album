export type CardHapticCue =
  | 'card-swipe'
  | 'pull-threshold'
  | 'card-refresh'
  | 'pinch-threshold'
  | 'pinch-open'
  | 'card-shred';

export const HAPTIC_CARDS_STORAGE_KEY = 'shiguang-haptic-cards';
export const HAPTIC_TRAIL_STORAGE_KEY = 'shiguang-haptic-trail';

export function readHapticPreference(raw: string | null): boolean {
  return raw !== 'false';
}

export function syncHapticPreference(path: string, scope: 'cards' | 'trail', enabled: boolean): Promise<void> {
  if (!path) return Promise.resolve();
  return fetch(`${path}haptic-preference/${scope}/${enabled ? 'on' : 'off'}`, { cache: 'no-store' })
    .then(() => undefined, () => undefined);
}

export function triggerCardHaptic(path: string, enabled: boolean, cue: CardHapticCue) {
  if (!enabled) return;
  if (path) {
    void fetch(`${path}haptic/${cue}`, { cache: 'no-store' }).catch(() => {});
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const patterns: Record<CardHapticCue, number | number[]> = {
      'card-swipe': 10,
      'pull-threshold': 12,
      'card-refresh': [9, 34, 11, 34, 15],
      'pinch-threshold': 12,
      'pinch-open': [12, 22, 16],
      'card-shred': [14, 18, 12, 18, 16, 18, 12, 20, 15, 22, 10, 26, 8],
    };
    try { navigator.vibrate(patterns[cue]); } catch { /* ignore */ }
  }
}

export function triggerOfflineTrailHaptic(
  path: string,
  enabled: boolean,
  distanceMeters: number,
  durationMs: number,
  kind: string,
) {
  if (!enabled || !Number.isFinite(distanceMeters) || distanceMeters < 0) return;
  const dist = Math.round(distanceMeters);
  const dur = Math.max(0, Math.min(6000, Math.round(durationMs)));
  const safeKind = kind === 'road' || kind === 'transfer' ? kind : 'local';
  if (path) {
    void fetch(`${path}haptic-trail/${dist}/${dur}/${safeKind}`, { cache: 'no-store' }).catch(() => {});
  }
}

export function cancelTrailHaptic(path: string) {
  if (!path) return;
  void fetch(`${path}haptic/trail-cancel`, { cache: 'no-store' }).catch(() => {});
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
