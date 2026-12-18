import assert from 'node:assert/strict';
import test from 'node:test';

import { demoAlbums, demoPhotos, type Photo } from '../data.ts';
import {
  filterPhotos,
  formatPhotoDate,
  getDateExtent,
  getMonthBuckets,
  haversineKm,
} from './photos.ts';

function photo(
  id: string,
  takenAt: string,
  overrides: Partial<Photo> = {},
): Photo {
  return {
    id,
    albumId: 'kyoto',
    src: 'https://example.test/photo.jpg',
    thumbnail: 'https://example.test/thumbnail.jpg',
    title: id,
    location: '示例地点',
    takenAt,
    source: 'demo',
    ...overrides,
  };
}

test('组合筛选同时应用相册、时间和距离，缺失 GPS 不参与附近筛选', () => {
  const photos = [
    photo('match', '2024-02-15T10:00:00.000Z', { lat: 35, lng: 135 }),
    photo('wrong-album', '2024-02-15T10:00:00.000Z', {
      albumId: 'tokyo',
      lat: 35,
      lng: 135,
    }),
    photo('too-early', '2024-01-01T10:00:00.000Z', { lat: 35, lng: 135 }),
    photo('no-gps', '2024-02-15T10:00:00.000Z'),
  ];

  const result = filterPhotos(photos, {
    albumId: 'kyoto',
    start: Date.parse('2024-02-01T00:00:00.000Z'),
    end: Date.parse('2024-02-29T23:59:59.999Z'),
    near: { lat: 35, lng: 135, radiusKm: 2 },
  });

  assert.deepEqual(result.map(({ id }) => id), ['match']);
  assert.equal(filterPhotos(photos, { start: 0 }).some(({ id }) => id === 'no-gps'), true);
});

test('月份桶包含空月，并正确覆盖闰年二月月末', () => {
  const photos = [
    photo('jan', '2024-01-31T23:59:59.999Z'),
    photo('march', '2024-03-01T00:00:00.000Z'),
  ];
  const buckets = getMonthBuckets(photos);

  assert.deepEqual(buckets.map(({ key, count }) => [key, count]), [
    ['2024-01', 1],
    ['2024-02', 0],
    ['2024-03', 1],
  ]);
  assert.equal(buckets[1].end, Date.parse('2024-02-29T23:59:59.999Z'));
});

test('距离使用球面距离，非法坐标不会被附近筛选接纳', () => {
  assert.ok(Math.abs(haversineKm(35, 135, 36, 135) - 111.2) < 0.2);
  assert.equal(haversineKm(91, 135, 36, 135), Number.POSITIVE_INFINITY);
  assert.deepEqual(
    filterPhotos(
      [photo('invalid', '2024-01-01T00:00:00.000Z', { lat: 91, lng: 135 })],
      { near: { lat: 35, lng: 135, radiusKm: 10_000 } },
    ),
    [],
  );
});

test('空数据返回空范围和空月份；中文日期格式稳定', () => {
  assert.deepEqual(getDateExtent([]), [0, 0]);
  assert.deepEqual(getMonthBuckets([]), []);
  assert.equal(formatPhotoDate(photo('one', '2024-12-08T23:30:00.000Z')), '2024年12月8日');
});

test('大相册日期范围不受函数参数数量限制，月份总数准确', () => {
  const first = photo('first', '2015-01-01T00:00:00.000Z');
  const last = photo('last', '2025-12-31T23:59:59.999Z');
  const photos = [...Array<Photo>(150_000).fill(first), last, photo('invalid', 'invalid')];
  assert.deepEqual(getDateExtent(photos), [Date.parse(first.takenAt), Date.parse(last.takenAt)]);
  const buckets = getMonthBuckets(photos);
  assert.equal(buckets.length, 132);
  assert.equal(buckets[0].count, 150_000);
  assert.equal(buckets.at(-1)?.count, 1);
  assert.equal(buckets.reduce((count, bucket) => count + bucket.count, 0), 150_001);
});

test('示例数据覆盖三个相册和十二个月，并保持稳定时间顺序', () => {
  assert.equal(demoAlbums.length, 3);
  assert.equal(demoPhotos.length, 96);
  assert.deepEqual(
    demoAlbums.map(({ id }) => [id, demoPhotos.filter(({ albumId }) => albumId === id).length]),
    [
      ['kyoto', 32],
      ['fuji', 32],
      ['tokyo', 32],
    ],
  );
  assert.equal(getMonthBuckets(demoPhotos).length, 12);
  assert.ok(
    demoPhotos.every((item, index) =>
      index === 0 || Date.parse(demoPhotos[index - 1].takenAt) <= Date.parse(item.takenAt),
    ),
  );
  assert.ok(
    demoPhotos.every(
      ({ lat, lng, location, source }) =>
        lat !== undefined &&
        lng !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180 &&
        location.includes('示例地点') &&
        source === 'demo',
    ),
  );
});
