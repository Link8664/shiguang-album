import assert from 'node:assert/strict';
import test from 'node:test';
import {
  pickStartupAlbum,
  readDefaultAlbumPreference,
  readLastAlbumId,
  saveDefaultAlbumPreference,
  saveLastAlbumId,
} from '../../android/web/defaultAlbum.ts';
import type { Album } from '../../android/web/library.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

const available: Album[] = [
  { id: 'all', name: '所有照片', count: 120 },
  { id: 'dcim', name: 'DCIM', count: 80 },
  { id: 'cam', name: 'Camera', count: 60 },
];
const samples: Album[] = [
  { id: 'kyoto', name: '京都秋行', count: 2 },
];

test('默认相册偏好支持记忆上次浏览与固定指定相册', () => {
  const store = memoryStorage();
  assert.deepEqual(readDefaultAlbumPreference(store), { mode: 'last', albumId: 'all' });

  saveLastAlbumId('cam', store);
  assert.equal(readLastAlbumId(store), 'cam');
  assert.equal(
    pickStartupAlbum({ available, samples, preference: readDefaultAlbumPreference(store), lastAlbumId: readLastAlbumId(store) })?.id,
    'cam',
  );

  const fixed = saveDefaultAlbumPreference({ mode: 'fixed', albumId: 'dcim' }, store);
  assert.deepEqual(readDefaultAlbumPreference(store), fixed);
  assert.equal(
    pickStartupAlbum({ available, samples, preference: fixed, lastAlbumId: 'cam' })?.id,
    'dcim',
  );
});

test('默认相册失效或有缓存恢复请求时安全回退', () => {
  assert.equal(
    pickStartupAlbum({
      available, samples,
      resumeId: 'dcim',
      preference: { mode: 'fixed', albumId: 'cam' },
      lastAlbumId: 'kyoto',
    })?.id,
    'dcim',
  );
  assert.equal(
    pickStartupAlbum({
      available, samples,
      preference: { mode: 'fixed', albumId: 'deleted-album' },
      lastAlbumId: 'cam',
    })?.id,
    'all',
  );
  assert.equal(
    pickStartupAlbum({
      available, samples,
      preference: { mode: 'fixed', albumId: 'kyoto' },
    })?.id,
    'kyoto',
  );
});
