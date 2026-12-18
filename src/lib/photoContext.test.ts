import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { festivalsForDate, photoDay, weatherTarget } from '../../android/web/photoContext.ts';

type PhotoOptions = Partial<Photo> & { capturedAtMs?: number };

function photo(id: string, takenAt: string, options: PhotoOptions = {}): Photo {
  return {
    id,
    albumId: 'local',
    src: '',
    thumbnail: '',
    title: id,
    location: '',
    source: 'local',
    timeSource: 'media',
    takenAt,
    ...options,
  } as Photo;
}

function labels(date: string): string[] {
  return festivalsForDate(date).map(item => item.label);
}

test('春节随公历年份变化，闰月不重复固定农历节日', () => {
  assert.ok(labels('2024-02-10').includes('春节'));
  assert.ok(labels('2025-01-29').includes('春节'));
  assert.ok(!labels('2024-01-29').includes('春节'));

  assert.ok(labels('2023-02-21').includes('龙头节'));
  assert.ok(!labels('2023-03-23').includes('龙头节'));
});

test('清明节气、公历节日与除夕均可离线识别', () => {
  assert.ok(labels('2024-04-04').includes('清明节'));
  assert.ok(labels('2025-01-01').includes('元旦节'));
  assert.ok(labels('2025-05-01').includes('劳动节'));
  assert.ok(labels('2025-12-25').includes('圣诞节'));
  assert.ok(labels('2025-01-28').includes('除夕'));
});

test('法定假期日使用假期标签，调休工作日不产生庆祝', () => {
  assert.ok(labels('2025-02-04').includes('春节假期'));
  assert.deepEqual(labels('2025-01-26'), []);
  // lunar-javascript 1.7.9 includes the published 2027 schedule.
  assert.deepEqual(labels('2027-01-31'), []);
  assert.ok(labels('2027-02-05').includes('除夕'));
});

test('同一 UTC 时刻按上海与美洲拍摄地跨日换算', () => {
  const time = Date.parse('2025-01-01T00:30:00.000Z');
  const shanghai = photo('shanghai', '1999-09-09T09:09:00.000Z', {
    capturedAtMs: time,
    lat: 31.23,
    lng: 121.47,
  });
  const losAngeles = photo('los-angeles', '1999-09-09T09:09:00.000Z', {
    capturedAtMs: time,
    lat: 34.05,
    lng: -118.24,
  });

  assert.deepEqual(photoDay(shanghai), { date: '2025-01-01', zone: 'Asia/Shanghai', time });
  assert.deepEqual(photoDay(losAngeles), { date: '2024-12-31', zone: 'America/Los_Angeles', time });
});

test('同一天同一 0.1 度网格的照片共享天气 key，小时不进入 key', () => {
  const first = photo('first', '2025-06-01T00:00:00.000Z', {
    capturedAtMs: Date.parse('2025-06-01T01:00:00.000Z'), lat: 31.231, lng: 121.471,
  });
  const second = photo('second', '2025-06-01T00:00:00.000Z', {
    capturedAtMs: Date.parse('2025-06-01T12:00:00.000Z'), lat: 31.234, lng: 121.474,
  });
  const a = weatherTarget(first);
  const b = weatherTarget(second);

  assert.ok(a && b);
  assert.equal(a.key, b.key);
  assert.equal(a.key, '312:1215:Asia/Shanghai:2025-06-01');
  assert.notEqual(a.time, b.time);
});

test('文件时间、无 GPS、无真实瞬时值及 demo 均不会伪造天气目标', () => {
  const fileOnly = photo('file', '2025-01-01T12:00:00.000Z', {
    timeSource: 'file', lat: 31.2, lng: 121.5,
  });
  const noGps = photo('no-gps', '2025-01-29T12:00:00.000Z');
  const noInstant = photo('no-instant', '2025-01-29T12:00:00.000Z', {
    lat: 31.2, lng: 121.5,
  });
  const demo = photo('demo', '2025-01-29T12:00:00.000Z', {
    source: 'demo', capturedAtMs: Date.parse('2025-01-29T12:00:00.000Z'), lat: 31.2, lng: 121.5,
  });

  assert.equal(photoDay(fileOnly), undefined);
  assert.equal(weatherTarget(fileOnly), undefined);
  assert.deepEqual(photoDay(noGps), { date: '2025-01-29' });
  assert.equal(weatherTarget(noGps), undefined);
  assert.deepEqual(photoDay(noInstant), { date: '2025-01-29' });
  assert.equal(weatherTarget(noInstant), undefined);
  assert.deepEqual(photoDay(demo), {
    date: '2025-01-29', zone: 'Asia/Shanghai', time: Date.parse('2025-01-29T12:00:00.000Z'),
  });
  assert.equal(weatherTarget(demo), undefined);
  assert.ok(labels(photoDay(demo)!.date).includes('春节'));
});
