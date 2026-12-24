import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import {
  SOLAR_TERMS, festivalGroupsForLocale, festivalSelected, festivalsForDate, isSolarTermLocale, photoDay, weatherTarget,
} from '../../android/web/photoContext.ts';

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

test('二十四节气完整识别，仅简中与繁中展示，且清明不重复', () => {
  assert.equal(SOLAR_TERMS.length, 24);
  assert.ok(labels('2026-02-04').includes('立春'));
  assert.ok(labels('2026-03-05').includes('惊蛰'));
  assert.ok(labels('2026-04-20').includes('谷雨'));
  assert.ok(labels('2026-06-21').includes('夏至'));
  assert.ok(labels('2026-08-23').includes('处暑'));
  assert.ok(labels('2026-12-22').includes('冬至'));

  // 2025-02-03 既是春节假期又是立春，两者共存
  const both = labels('2025-02-03');
  assert.ok(both.includes('春节假期'));
  assert.ok(both.includes('立春'));

  // 清明只生成清明节，不重复生成“清明”
  const qingming = labels('2024-04-04');
  assert.ok(qingming.includes('清明节'));
  assert.ok(!qingming.includes('清明'));

  // 非中繁语言隐藏二十四节气（清明节作为法定节假日仍保留）
  assert.equal(isSolarTermLocale('zh-CN'), true);
  assert.equal(isSolarTermLocale('zh-TW'), true);
  assert.equal(isSolarTermLocale('en'), false);
  assert.equal(isSolarTermLocale('ja'), false);
  assert.equal(isSolarTermLocale('ko'), false);

  const solsticeNonZh = festivalsForDate('2026-06-21', { includeSolarTerms: false }).map(item => item.label);
  assert.ok(!solsticeNonZh.includes('夏至'));
  assert.ok(solsticeNonZh.includes('父亲节'));
  assert.deepEqual(festivalsForDate('2026-03-05', { includeSolarTerms: false }), []);
  assert.ok(festivalsForDate('2024-04-04', { includeSolarTerms: false }).some(item => item.label === '清明节'));
  assert.equal(festivalSelected({ id: 'solar-term:立春', label: '立春' }, true, false), false);
  assert.equal(festivalSelected({ id: 'solar-term:立春', label: '立春' }, true, true), true);

  assert.ok(festivalGroupsForLocale('zh-CN').some(g => g.id === 'solar-terms' && g.names.length === 24));
  assert.ok(festivalGroupsForLocale('zh-TW').some(g => g.id === 'solar-terms' && g.names.length === 24));
  assert.ok(!festivalGroupsForLocale('en').some(g => g.id === 'solar-terms'));
  assert.ok(!festivalGroupsForLocale('ja').some(g => g.id === 'solar-terms'));
  assert.ok(!festivalGroupsForLocale('ko').some(g => g.id === 'solar-terms'));
});

