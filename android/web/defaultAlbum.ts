import type { Album } from './library.ts';

export type DefaultAlbumMode = 'last' | 'fixed';

export type DefaultAlbumPreference = {
  mode: DefaultAlbumMode;
  albumId: string;
};

export const DEFAULT_ALBUM_MODE_KEY = 'shiguang-default-album-mode';
export const DEFAULT_ALBUM_ID_KEY = 'shiguang-default-album-id';
export const LAST_ALBUM_ID_KEY = 'shiguang-last-album-id';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function safeStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function readDefaultAlbumPreference(storage?: StorageLike | null): DefaultAlbumPreference {
  const store = safeStorage(storage);
  if (!store) return { mode: 'last', albumId: 'all' };
  const rawMode = store.getItem(DEFAULT_ALBUM_MODE_KEY);
  const mode: DefaultAlbumMode = rawMode === 'fixed' ? 'fixed' : 'last';
  const rawId = store.getItem(DEFAULT_ALBUM_ID_KEY)?.trim() ?? '';
  return { mode, albumId: rawId || 'all' };
}

export function saveDefaultAlbumPreference(
  preference: DefaultAlbumPreference,
  storage?: StorageLike | null,
): DefaultAlbumPreference {
  const normalized: DefaultAlbumPreference = {
    mode: preference.mode === 'fixed' ? 'fixed' : 'last',
    albumId: preference.albumId.trim() || 'all',
  };
  const store = safeStorage(storage);
  if (store) {
    store.setItem(DEFAULT_ALBUM_MODE_KEY, normalized.mode);
    store.setItem(DEFAULT_ALBUM_ID_KEY, normalized.albumId);
  }
  return normalized;
}

export function readLastAlbumId(storage?: StorageLike | null): string | undefined {
  const value = safeStorage(storage)?.getItem(LAST_ALBUM_ID_KEY)?.trim();
  return value || undefined;
}

export function saveLastAlbumId(albumId: string, storage?: StorageLike | null): void {
  const value = albumId.trim();
  if (!value) return;
  safeStorage(storage)?.setItem(LAST_ALBUM_ID_KEY, value);
}

export function pickStartupAlbum(options: {
  available: readonly Album[];
  samples: readonly Album[];
  resumeId?: string;
  preference: DefaultAlbumPreference;
  lastAlbumId?: string;
}): Album | undefined {
  const { available, samples, resumeId, preference, lastAlbumId } = options;
  const findAlbum = (id?: string) => {
    if (!id) return undefined;
    return available.find(item => item.id === id) ?? samples.find(item => item.id === id);
  };
  if (resumeId) {
    const resumed = findAlbum(resumeId);
    if (resumed) return resumed;
  }
  const preferredId = preference.mode === 'fixed' ? preference.albumId : lastAlbumId;
  const preferred = findAlbum(preferredId);
  if (preferred) return preferred;
  return available.find(item => item.id === 'all') ?? available[0];
}
