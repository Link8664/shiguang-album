import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarText, festivalsForDate } from '../../android/web/photoContext.ts';
import { defaultMapTextLayout, mapCelebrationLanguage, mapTextLanguage, mapTextReadouts, mapTextVerticalUnits, readMapTextPreferences } from '../../android/web/mapText.ts';
import { createCityIndex, playbackPlace } from '../../android/web/geoAlbums.ts';
import { captureLightReadout } from '../../android/web/captureLight.ts';

test('地图文字保留旧版天气样式并校正超出范围的字体和位置', () => {
  const migrated = readMapTextPreferences(null, 'glass');
  assert.deepEqual(migrated.layouts.weather, { style: 'glass', size: 26, x: 50, y: 0, vertical: false });
  const saved = readMapTextPreferences(JSON.stringify({ language: 'zh-Hant', dateSource: 'today',
    layouts: { holiday: { style: 'stamp', size: 80, x: -3, y: 145, vertical: true }, date: { style: 'invalid', size: 2 } } }));
  assert.deepEqual(saved.layouts.holiday, { style: 'stamp', size: 68, x: 0, y: 100, vertical: true });
  assert.equal(saved.layouts.date.style, 'overlay');
  assert.equal(saved.layouts.date.size, 12);
  assert.equal(saved.dateSource, 'today');
  assert.equal(saved.language, 'zh-Hant');
  assert.deepEqual(readMapTextPreferences(JSON.stringify(saved)), saved);
});

test('地图文字首次打开与重置使用五个位置的十二号浮光大字，保留已经保存的布局', () => {
  const defaults = readMapTextPreferences(null);
  const layout = (x: number, y: number) => ({ style: 'overlay', size: 12, x, y, vertical: false });
  assert.equal(defaults.language, 'zh-Hans');
  assert.deepEqual(defaults.layouts, {
    weather: layout(100, 0), holiday: layout(50, 0), date: layout(0, 0), place: layout(0, 100), sun: layout(100, 100),
  });
  for (const layer of ['weather', 'holiday', 'date', 'place', 'sun'] as const) {
    assert.deepEqual(defaultMapTextLayout(layer), defaults.layouts[layer]);
  }
  const custom = { ...defaults, language: 'zh-Hant', layouts: { ...defaults.layouts,
    date: { style: 'stamp', size: 29, x: 4, y: 72, vertical: true } } };
  assert.deepEqual(readMapTextPreferences(JSON.stringify(custom)), custom);
});

test('地名使用离线省市信息，远离城市中心时标为附近，并忽略无匹配坐标', () => {
  const cities = createCityIndex([['苏州', '', 'Jiangsu · China', 31.3, 120.6, 5_000_000]]);
  assert.deepEqual(playbackPlace(cities, { lat: 31.3, lng: 120.6 }), ['苏州', '江苏省']);
  assert.deepEqual(playbackPlace(cities, { lat: 31.6, lng: 120.6 }), ['苏州附近', '江苏省']);
  assert.equal(playbackPlace(cities, { lat: 40, lng: 116 }), undefined);
  assert.equal(playbackPlace(cities, {}), undefined);
  const saved = readMapTextPreferences('{"placeEnabled":false}');
  assert.equal(saved.placeEnabled, false);
  assert.deepEqual(mapTextReadouts(saved, { place: ['苏州', '江苏省'] }), []);
});

test('公历、星期和闰月农历按同一天独立显示，支持繁体', () => {
  assert.deepEqual(calendarText('2023-03-23'), {
    gregorian: '2023年3月23日', weekday: '星期四', lunar: '农历闰二月初二',
  });
  assert.equal(calendarText('2023-02-29'), undefined);
  const preferences = readMapTextPreferences('{"language":"zh-Hant","dateFields":{"weekday":false}}');
  const date = mapTextReadouts(preferences, { date: calendarText('2023-03-23') })[0];
  assert.deepEqual(date.lines, ['2023年3月23日', '農曆閏二月初二']);
  assert.deepEqual(mapTextReadouts({ ...preferences, dateEnabled: false }, { date: calendarText('2023-03-23') }), []);
});

test('繁体覆盖内置节日与天气，保留用户日历的生日姓名', () => {
  const holiday = festivalsForDate('2026-10-01').find(item => item.label === '国庆节')!;
  assert.equal(mapCelebrationLanguage(holiday, 'zh-Hant').label, '國慶節');
  const birthday = { id: 'birthday:张小龙', label: '张小龙的生日' };
  assert.deepEqual(mapCelebrationLanguage(birthday, 'zh-Hant'), birthday);
  assert.equal(mapTextLanguage('多云 · 阵雨 · 气温', 'zh-Hant'), '多雲 · 陣雨 · 氣溫');
});

test('竖排把年份、温度和组合 emoji 作为一个单位', () => {
  assert.deepEqual(mapTextVerticalUnits('2026年10月1日'), ['2026', '年', '10', '月', '1', '日']);
  assert.deepEqual(mapTextVerticalUnits('−2.5～3℃'), ['−2.5～3℃']);
  assert.deepEqual(mapTextVerticalUnits('生日👩‍👧'), ['生', '日', '👩‍👧']);
  assert.deepEqual(mapTextVerticalUnits('日出 06:45'), ['日', '出', '06:45']);
});

test('日出日落沿用旧显示开关，并能独立保存地图样式和图形', () => {
  const sunlight = captureLightReadout({ minute: 1000, period: '傍晚', sun: { sunrise: 407, sunset: 1012 } });
  const hidden = readMapTextPreferences(null, null, 'false');
  assert.deepEqual(mapTextReadouts(hidden, { sunlight }), []);
  const saved = readMapTextPreferences('{"sunEnabled":true,"layouts":{"sun":{"style":"plain","size":16,"x":82,"y":7,"vertical":true}}}', null, 'false');
  const [readout] = mapTextReadouts(saved, { sunlight });
  assert.deepEqual({ ...readout, sunArc: undefined }, {
    layer: 'sun', style: 'plain', size: 16, x: 82, y: 7, vertical: true,
    lines: ['傍晚 16:40', '日出 06:47', '日落 16:52'], sunArc: undefined,
  });
  assert.ok(readout.sunArc && readout.sunArc.marker[1] < readout.sunArc.horizon);
});

test('繁体准确转换二十四节气字形，且不影响普通地名中的谷字', () => {
  assert.equal(mapTextLanguage('惊蛰', 'zh-Hant'), '驚蟄');
  assert.equal(mapTextLanguage('谷雨', 'zh-Hant'), '穀雨');
  assert.equal(mapTextLanguage('小满', 'zh-Hant'), '小滿');
  assert.equal(mapTextLanguage('芒种', 'zh-Hant'), '芒種');
  assert.equal(mapTextLanguage('处暑', 'zh-Hant'), '處暑');
  assert.equal(mapTextLanguage('山谷 · 曼谷', 'zh-Hant'), '山谷 · 曼谷');
});

