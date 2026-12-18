import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { photoTrail } from '../../android/web/trail.ts';
import { readBirthdayYear } from '../../android/web/useBirthdayDates.ts';
import { readFestivalSelection } from '../../android/web/photoContext.ts';
import { contextWeatherTarget, photoCelebrations, trailCelebrations, uniqueWeatherTargets, weatherDisplay, type WeatherResult } from '../../android/web/weatherDisplay.ts';
import { filterPhotosByWeather } from '../../android/web/weatherFilter.ts';

function picture(id: string, instant: string, lat = 30.25, lng = 120.17): Photo {
  const time = Date.parse(instant);
  return { id, albumId: 'local', src: '', thumbnail: '', title: id, location: '杭州', takenAt: instant,
    capturedAtMs: time, timeSource: 'media', source: 'local', lat, lng };
}

test('同一日同一位置的照片共用一个天气缓存，按原始拍摄小时呈现不同天气', () => {
  const morning = picture('am', '2019-09-30T23:00:00.000Z');
  const night = picture('pm', '2019-10-01T12:00:00.000Z');
  const targets = uniqueWeatherTargets([morning, night]);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].date, '2019-10-01');
  const result: WeatherResult = { key: targets[0].key, status: 'ready', weather: { code: 65, min: 22.2, max: 25,
    provisional: false, fetchedAt: 1, hours: [
      { time: morning.capturedAtMs!, code: 3, temp: 23.3 }, { time: night.capturedAtMs!, code: 65, temp: 22.8 },
    ] } };
  assert.equal(weatherDisplay(contextWeatherTarget(morning), result)?.kind, 'cloud');
  assert.equal(weatherDisplay(contextWeatherTarget(night), result)?.temperature, '22.8℃');
  assert.equal(weatherDisplay(contextWeatherTarget(night), result)?.kind, 'rain');
  assert.equal(weatherDisplay(contextWeatherTarget(picture('elsewhere', morning.takenAt, 31.21, 121.47)), result), undefined);
});

test('无拍摄小时数据时明确显示当日温度范围，空数据及失败不产生天气特效', () => {
  const target = contextWeatherTarget(picture('photo', '2024-02-10T02:00:00.000Z'))!;
  const summary: WeatherResult = { key: target.key, status: 'ready', weather: {
    code: 71, min: -3, max: -1, hours: [], provisional: false, fetchedAt: 1 } };
  assert.equal(weatherDisplay(target, summary)?.hourly, false);
  assert.equal(weatherDisplay(target, summary)?.thermal, 'cold');
  assert.equal(weatherDisplay(target, summary)?.temperature, '-3～-1℃');
  assert.equal(weatherDisplay(target, { ...summary, weather: { ...summary.weather!,
    hours: [{ time: target.time, code: null, temp: -2 }] } })?.kind, 'snow');
  assert.equal(weatherDisplay(target, { ...summary, status: 'error' }), undefined);
  assert.equal(weatherDisplay(target, { ...summary, weather: { ...summary.weather!, code: null, min: null, max: null } }), undefined);
});

test('天气筛选可以多选，并按独立条件查找无天气记录的照片', () => {
  const photos = [{ id: 'missing' }, { id: 'rain' }, { id: 'sun' }, { id: 'snow' }];
  const index = new Map([['rain', 'rain'], ['sun', 'sun'], ['snow', 'snow']] as const);
  assert.deepEqual(filterPhotosByWeather(photos, index, ['rain', 'snow']), [photos[1], photos[3]]);
  assert.deepEqual(filterPhotosByWeather(photos, index, ['none']), [photos[0]]);
  assert.equal(filterPhotosByWeather(photos, index, []), photos);
});

test('轨迹节日与生日标记落在当日第一张照片，后续同日照片复用标签', () => {
  const photos = [picture('first', '2019-09-30T23:00:00.000Z'), picture('second', '2019-10-01T11:00:00.000Z'),
    picture('next', '2019-10-02T04:00:00.000Z')];
  const birthdays = new Map([['2019-10-01', ['朋友生日']]]);
  assert.ok(photoCelebrations(photos[0], true, birthdays).some(item => item.label.includes('国庆')));
  assert.ok(photoCelebrations(photos[0], false, birthdays).some(item => item.label === '朋友生日'));
  const marks = trailCelebrations(photoTrail(photos), true, birthdays);
  assert.deepEqual(marks.map(mark => mark.step), [0, 2]);
  assert.match(marks[0].label, /朋友生日/);
});

test('所选节日限制回放节点与当天标签，生日仍由独立设置控制', () => {
  const nationalDay = picture('national-day', '2019-10-01T02:00:00.000Z');
  const christmas = picture('christmas', '2019-12-25T02:00:00.000Z');
  const ordinary = picture('ordinary', '2019-12-27T02:00:00.000Z');
  const birthdays = new Map([['2019-12-25', ['朋友生日']]]);
  const onlyNationalDay = readFestivalSelection('["国庆节","国庆节","未知项"]')!;
  assert.deepEqual([...onlyNationalDay], ['国庆节']);
  assert.deepEqual(photoCelebrations(nationalDay, onlyNationalDay, birthdays).map(item => item.label), ['国庆节']);
  assert.deepEqual(photoCelebrations(christmas, onlyNationalDay, birthdays).map(item => item.label), ['朋友生日']);
  assert.deepEqual(photoCelebrations(ordinary, onlyNationalDay, birthdays), []);
  assert.deepEqual(trailCelebrations(photoTrail([nationalDay, christmas, ordinary]), onlyNationalDay, birthdays)
    .map(({ step, date }) => ({ step, date })), [{ step: 0, date: '2019-10-01' }, { step: 1, date: '2019-12-25' }]);
  assert.deepEqual(photoCelebrations(nationalDay, readFestivalSelection('[]')!, birthdays), []);
});

test('设备时区夏令时回拨时轨迹仍按真实拍摄时刻排序', () => {
  const first = { ...picture('early', '2025-11-02T05:30:00.000Z'), takenAt: '2025-11-02T01:30:00.000Z' };
  const second = { ...picture('late', '2025-11-02T06:00:00.000Z'), takenAt: '2025-11-02T01:00:00.000Z' };
  assert.deepEqual(photoTrail([second, first]).map(stop => stop.photo.id), ['early', 'late']);
});

test('日历年份读取瞬时失败后自动重试，返回生日事件', async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = (async () => {
    if (++attempts === 1) throw new Error('calendar provider busy');
    return new Response(JSON.stringify([{ date: '2025-01-01', labels: ['朋友生日'] }]), { status: 200 });
  }) as typeof fetch;
  try {
    const rows = await readBirthdayYear('/phone/test/', 2025, new AbortController().signal, [0]);
    assert.equal(attempts, 2);
    assert.deepEqual(rows, [{ date: '2025-01-01', labels: ['朋友生日'] }]);
  } finally { globalThis.fetch = originalFetch; }
});
