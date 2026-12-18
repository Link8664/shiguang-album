import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarText, festivalsForDate } from '../../android/web/photoContext.ts';
import { mapCelebrationLanguage, mapTextLanguage, mapTextReadouts, mapTextVerticalUnits, readMapTextPreferences } from '../../android/web/mapText.ts';

test('地图文字保留旧版天气样式并校正超出范围的字体和位置', () => {
  const migrated = readMapTextPreferences(null, 'glass');
  assert.deepEqual(migrated.layouts.weather, { style: 'glass', size: 26, x: 50, y: 0, vertical: false });
  const saved = readMapTextPreferences(JSON.stringify({ language: 'zh-Hant', dateSource: 'today',
    layouts: { holiday: { style: 'stamp', size: 80, x: -3, y: 145, vertical: true }, date: { style: 'invalid', size: 2 } } }));
  assert.deepEqual(saved.layouts.holiday, { style: 'stamp', size: 68, x: 0, y: 100, vertical: true });
  assert.equal(saved.layouts.date.style, 'glass');
  assert.equal(saved.layouts.date.size, 12);
  assert.equal(saved.dateSource, 'today');
  assert.equal(saved.language, 'zh-Hant');
  assert.deepEqual(readMapTextPreferences(JSON.stringify(saved)), saved);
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
});
