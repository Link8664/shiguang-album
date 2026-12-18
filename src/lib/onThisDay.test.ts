import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { anniversaryPhotoIds, anniversaryPhotos, buildAnniversaryModel, filterAnniversaryPhotos, isValidAnniversaryDate, localAnniversaryDate } from '../../android/web/onThisDay.ts';

function photo(id: string, takenAt: string, options: Partial<Photo> = {}): Photo {
  return { id, albumId: 'local', src: '', thumbnail: '', title: id, location: '', source: 'local', timeSource: 'media', takenAt, ...options };
}

test('历年今日按相机墙钟月日一次聚合并按年份倒序', () => {
  const model = buildAnniversaryModel([
    photo('2024-late', '2024-12-17T22:00:00.000Z'),
    photo('2026', '2026-12-17T08:00:00.000Z', { lat: 31.2, lng: 121.4 }),
    photo('between', '2025-12-18T08:00:00.000Z', { lat: 30, lng: 120 }),
    photo('2024-early', '2024-12-17T01:00:00.000Z', { lat: 91, lng: 0 }),
    photo('file', '2023-12-17T08:00:00.000Z', { timeSource: 'file' }),
    photo('invalid', 'not-a-date'),
  ], { month: 12, day: 17 });

  assert.deepEqual(model.years.map(item => item.year), [2026, 2024]);
  assert.deepEqual({ total: model.total, located: model.located }, { total: 3, located: 1 });
  assert.deepEqual(model.years[1].photos.map(item => item.id), ['2024-early', '2024-late']);
  assert.deepEqual([...anniversaryPhotoIds(model, null)], ['2026', '2024-early', '2024-late']);
  assert.deepEqual(anniversaryPhotos(model, 2026).map(item => item.id), ['2026']);
  assert.deepEqual(anniversaryPhotos(model, 2025), []);
});

test('全部年份筛选只返回同月同日，不包含年份之间的日期', () => {
  const model = buildAnniversaryModel([
    photo('first', '2022-03-08T12:00:00Z'),
    photo('middle-before', '2023-03-07T12:00:00Z'),
    photo('middle-after', '2023-03-09T12:00:00Z'),
    photo('last', '2024-03-08T12:00:00Z'),
  ], { month: 3, day: 8 });
  assert.deepEqual(anniversaryPhotos(model).map(item => item.id), ['last', 'first']);
  assert.deepEqual(filterAnniversaryPhotos([
    photo('first', '2022-03-08T12:00:00Z'),
    photo('middle', '2023-08-03T12:00:00Z'),
    photo('last', '2024-03-08T12:00:00Z'),
  ], { month: 3, day: 8, year: null }).map(item => item.id), ['last', 'first']);
});

test('日期支持闰日并用设备本地年月日初始化', () => {
  assert.equal(isValidAnniversaryDate({ month: 2, day: 29 }), true);
  assert.equal(isValidAnniversaryDate({ month: 2, day: 30 }), false);
  assert.equal(isValidAnniversaryDate({ month: 13, day: 1 }), false);
  assert.deepEqual(localAnniversaryDate(new Date(2026, 1, 3, 23, 30)), { month: 2, day: 3 });
  assert.throws(() => buildAnniversaryModel([], { month: 4, day: 31 }), RangeError);
});
