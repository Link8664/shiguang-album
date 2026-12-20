export type StoredPlace = {
  id: string;
  name: string;
  subtitle?: string;
};

export type StoredClassification = {
  identity: string;
  city: StoredPlace;
  region: StoredPlace;
};

export type GeoAlbumSnapshot = {
  version: 1;
  classifications: Record<string, StoredClassification>;
  excludedAlbums: string[];
  excludedMembers: string[];
  analyzedAt?: number;
};

export const emptyGeoAlbumSnapshot = (): GeoAlbumSnapshot => ({
  version: 1,
  classifications: {},
  excludedAlbums: [],
  excludedMembers: [],
});

const DATABASE = 'my-photo-app-geo-albums';
const STORE = 'derived-analysis';
const SNAPSHOT_KEY = 'snapshot';
const EXCLUSIONS_KEY = 'shiguang-geo-album-exclusions-v1';

type GeoAlbumExclusions = Pick<GeoAlbumSnapshot, 'excludedAlbums' | 'excludedMembers'>;

function rememberExclusions(exclusions: GeoAlbumExclusions) {
  if (typeof localStorage === 'undefined') return;
  try {
    const value = JSON.stringify({ excludedAlbums: exclusions.excludedAlbums, excludedMembers: exclusions.excludedMembers });
    if (localStorage.getItem(EXCLUSIONS_KEY) !== value) localStorage.setItem(EXCLUSIONS_KEY, value);
  } catch { /* The IndexedDB snapshot remains available on the current origin. */ }
}

function restoreExclusions(snapshot: GeoAlbumSnapshot): GeoAlbumSnapshot {
  if (typeof localStorage === 'undefined') return snapshot;
  try {
    const saved = JSON.parse(localStorage.getItem(EXCLUSIONS_KEY) ?? 'null') as GeoAlbumExclusions | null;
    if (saved && Array.isArray(saved.excludedAlbums) && Array.isArray(saved.excludedMembers)
      && saved.excludedAlbums.every(value => typeof value === 'string')
      && saved.excludedMembers.every(value => typeof value === 'string')) {
      return { ...snapshot, excludedAlbums: saved.excludedAlbums, excludedMembers: saved.excludedMembers };
    }
  } catch { /* Recover the older IndexedDB preferences when possible. */ }
  if (snapshot.excludedAlbums.length || snapshot.excludedMembers.length) rememberExclusions(snapshot);
  return snapshot;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法打开地点相册存储'));
    request.onblocked = () => reject(new Error('地点相册存储正被其他页面占用'));
  });
}

function validSnapshot(value: unknown): value is GeoAlbumSnapshot {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<GeoAlbumSnapshot>;
  return item.version === 1 && !!item.classifications &&
    Array.isArray(item.excludedAlbums) && Array.isArray(item.excludedMembers);
}

export async function readGeoAlbumSnapshot(): Promise<GeoAlbumSnapshot> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readonly');
      const request = transaction.objectStore(STORE).get(SNAPSHOT_KEY);
      request.onsuccess = () => resolve(restoreExclusions(validSnapshot(request.result) ? request.result : emptyGeoAlbumSnapshot()));
      request.onerror = () => reject(request.error ?? new Error('无法读取地点相册'));
      transaction.onabort = () => reject(transaction.error ?? new Error('读取地点相册已中止'));
    });
  } finally {
    database.close();
  }
}

/** The whole derived state is committed by one IndexedDB transaction. */
export async function writeGeoAlbumSnapshot(snapshot: GeoAlbumSnapshot, stillActive: () => boolean = () => true): Promise<boolean> {
  const database = await openDatabase();
  try {
    if (!stillActive()) return false;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(snapshot, SNAPSHOT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('无法保存地点相册'));
      transaction.onabort = () => reject(transaction.error ?? new Error('保存地点相册已中止'));
    });
    rememberExclusions(snapshot);
    return true;
  } finally {
    database.close();
  }
}
