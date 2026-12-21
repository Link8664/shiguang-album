import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { memoryPoem, originalMemoryPoems, type MemoryPoem } from '../../android/web/memoryPoetry.ts';

const archive: MemoryPoem[] = JSON.parse(readFileSync(
  new URL('../../android/assets/memory-poetry.json', import.meta.url), 'utf8',
));
const catalog = [...originalMemoryPoems, ...archive];

test('the offline archive contains distinct complete works and identifiable Song lyrics', () => {
  assert.ok(archive.filter(poem => poem.form === 'ci').length >= 10_000);
  assert.ok(new Set(archive.map(poem => poem.author)).size > 1_000);
  assert.equal(new Set(catalog.map(poem => poem.id)).size, catalog.length);
  const texts = catalog.map(poem => poem.lines.join('').replace(/[^\p{Script=Han}]/gu, ''));
  assert.equal(new Set(texts).size, catalog.length);
  assert.ok(catalog.every(poem => poem.author && poem.title && poem.lines.length >= 2 && !/[□�]/u.test(poem.lines.join(''))));
  const lyric = catalog.find(poem => poem.title === '扬州慢 · 淮左名都' && poem.author === '姜夔');
  assert.ok(lyric);
  assert.ok(lyric.preface?.startsWith('淳熙丙申至日，予过维扬。'));
  assert.equal(lyric.lines.at(-1), '念桥边红药，年年知为谁生。');
});

test('consecutive photos from the same city and season get a wide range of unread works', () => {
  const recent: MemoryPoem[] = [];
  for (let day = 0; day < 384; day++) {
    const date = new Date(Date.UTC(2025, 0, 1 + day)).toISOString().slice(0, 10);
    const poem = memoryPoem({ date, city: '上海市', season: '冬', weather: 'rain', seed: 17 }, catalog, recent);
    assert.ok(!recent.some(prior => prior.id === poem.id));
    assert.ok(!poem.seasons || poem.seasons.includes('冬'));
    assert.ok(!poem.weather || poem.weather.includes('rain'));
    assert.ok(!poem.cities || poem.cities.includes('上海'));
    recent.push(poem);
  }
  assert.ok(recent.filter(poem => poem.form === 'ci').length > recent.length / 2);
  assert.ok(new Set(recent.map(poem => poem.author)).size > 80);
});

test('once all relevant works have been read, the oldest can be selected again', () => {
  const scope = originalMemoryPoems.filter(poem => poem.cities?.includes('杭州'));
  const recent = [...scope].reverse();
  const input = { date: '2025-05-01', city: '杭州市', weather: 'sun', seed: 4 } as const;
  assert.equal(memoryPoem(input, scope, recent), recent[0]);
});
