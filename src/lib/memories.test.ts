import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { buildRevisitMemories, buildTimeMemories, buildYearMemories } from '../../android/web/memories.ts';

function photo(id: string, takenAt: string, options: Partial<Photo> = {}): Photo {
  return {
    id, albumId: 'local', src: '', thumbnail: '', title: id, location: '',
    source: 'local', timeSource: 'media', takenAt, ...options,
  };
}

test('年度回顾只统计真实拍摄日期并汇总月份和定位', () => {
  const memories = buildYearMemories([
    photo('jan', '2025-01-03T08:00:00Z', { lat: 31.23, lng: 121.47 }),
    photo('mar', '2025-03-08T08:00:00Z'),
    photo('far', '2025-04-09T08:00:00Z', { lat: 39.9, lng: 116.4 }),
    photo('fallback', '2025-06-01T08:00:00Z', { timeSource: 'file' }),
    photo('invalid', 'not-a-date'),
  ]);
  assert.equal(memories.length, 1);
  assert.deepEqual({ year: memories[0].year, total: memories[0].total, located: memories[0].located, months: memories[0].months, placeGroups: memories[0].placeGroups },
    { year: 2025, total: 3, located: 2, months: [0, 2, 3], placeGroups: 2 });
  assert.deepEqual(memories[0].range, [Date.UTC(2025, 0, 1), Date.UTC(2026, 0, 1) - 1]);
  assert.equal(memories[0].firstAt, Date.parse('2025-01-03T08:00:00Z'));
  assert.equal(memories[0].lastAt, Date.parse('2025-04-09T08:00:00Z'));
});

test('欢愉时光按相机墙钟日期聚合并提供整日筛选范围', () => {
  const memories = buildTimeMemories([
    photo('next-day', '2025-03-09T00:01:00.000Z'),
    photo('late', '2025-03-08T23:59:00.000Z', { lat: 31.23, lng: 121.47 }),
    photo('early', '2025-03-08T00:01:00.000Z'),
    photo('file-date', '2025-03-10T12:00:00.000Z', { timeSource: 'file' }),
    photo('invalid-calendar', '2025-02-30T12:00:00.000Z'),
    photo('invalid', 'not-a-date'),
  ]);

  assert.deepEqual(memories.map(memory => memory.id), ['time-2025-03-09', 'time-2025-03-08']);
  assert.deepEqual({
    label: memories[1].label,
    total: memories[1].total,
    located: memories[1].located,
    firstAt: memories[1].firstAt,
    lastAt: memories[1].lastAt,
  }, {
    label: '欢愉时光-3月8号',
    total: 2,
    located: 1,
    firstAt: Date.parse('2025-03-08T00:01:00.000Z'),
    lastAt: Date.parse('2025-03-08T23:59:00.000Z'),
  });
  assert.deepEqual(memories[1].range, [Date.UTC(2025, 2, 8), Date.UTC(2025, 2, 9) - 1]);
  assert.deepEqual(memories[1].representatives.map(item => item.id), ['early', 'late']);
});

test('欢愉时光支持单张日期，代表照片有上限且不受输入顺序影响', () => {
  const items = Array.from({ length: 9 }, (_, index) => photo(
    `photo-${String(index).padStart(2, '0')}`,
    `2025-08-16T${String(index).padStart(2, '0')}:00:00.000Z`,
  ));
  const forward = buildTimeMemories(items)[0];
  const backward = buildTimeMemories([...items].reverse())[0];

  assert.equal(forward.total, 9);
  assert.equal(forward.representatives.length, 4);
  assert.deepEqual(forward.representatives.map(item => item.id), backward.representatives.map(item => item.id));
  assert.equal(buildTimeMemories([photo('only', '2024-01-02T03:04:05.000Z')])[0].total, 1);
});

test('故地重游要求精确 1km 内且真实日期至少相隔 30 天', () => {
  const included = buildRevisitMemories([
    photo('first', '2024-01-01T00:00:00Z', { lat: 30, lng: 120 }),
    photo('same-place', '2024-01-31T00:00:00Z', { lat: 30.004, lng: 120.004 }),
    photo('too-far', '2024-04-01T00:00:00Z', { lat: 30.02, lng: 120 }),
    photo('file-date', '2025-01-01T00:00:00Z', { lat: 30, lng: 120, timeSource: 'file' }),
  ]);
  assert.equal(included.length, 1);
  assert.equal(included[0].total, 2);
  assert.deepEqual(included[0].years, [2024]);

  assert.equal(buildRevisitMemories([
    photo('day-1', '2024-01-01T00:00:00Z', { lat: 30, lng: 120 }),
    photo('day-29', '2024-01-30T23:59:59Z', { lat: 30, lng: 120 }),
  ]).length, 0);
});

test('故地分组的顺序与 id 不受输入顺序影响', () => {
  const items = [
    photo('b', '2025-03-10T00:00:00Z', { lat: 35, lng: 135 }),
    photo('a', '2024-01-01T00:00:00Z', { lat: 35, lng: 135 }),
    photo('d', '2025-04-10T00:00:00Z', { lat: 40, lng: 116 }),
    photo('c', '2024-02-01T00:00:00Z', { lat: 40, lng: 116 }),
  ];
  const forward = buildRevisitMemories(items).map(item => item.id);
  const backward = buildRevisitMemories([...items].reverse()).map(item => item.id);
  assert.deepEqual(forward, backward);
  assert.equal(new Set(forward).size, 2);
});

test('5 万条记录使用空间分桶完成聚合并记录耗时', t => {
  const items = Array.from({ length: 50_000 }, (_, index) => photo(
    `bulk-${index}`,
    new Date(Date.UTC(2020, 0, 1) + index * 86_400_000).toISOString(),
    { lat: 31.2304, lng: 121.4737 },
  ));
  const started = performance.now();
  const result = buildRevisitMemories(items);
  const elapsed = performance.now() - started;
  t.diagnostic(`50k revisit aggregation: ${elapsed.toFixed(1)}ms`);
  assert.equal(result.length, 1);
  assert.equal(result[0].total, 50_000);
  assert.ok(Number.isFinite(elapsed));
});
