import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeTrailExtent, photoTrail, playbackDates, playbackInterval, readPlaybackSpeed, trailBreaks, trailPoints } from '../../android/web/trail.ts';
import { MAX_TRAIL_CHUNK_SIZE, trailChunk } from '../../android/web/trailTransport.ts';
import { matchCities } from '../../android/web/places.ts';
import type { Photo } from '../data';

function photo(id: string, takenAt: string, lat?: number, lng?: number): Photo {
  return { id, takenAt, lat, lng, title: '', location: '', albumId: 'all', src: '', thumbnail: '', source: 'local' };
}

test('轨迹按拍摄先后排序，保留同一地点的每张照片，缺少坐标的照片不进入地图', () => {
  const photos = [
    photo('late', '2026-08-04', 35, -179.7),
    photo('duplicate', '2026-08-02', 35.0001, 179.5),
    photo('start', '2026-08-01', 35, 179.5),
    photo('missing', '2026-08-03', 0),
  ];
  const trail = photoTrail(photos);
  assert.deepEqual(trail.map(stop => stop.photo.id), ['start', 'duplicate', 'late']);
  assert.deepEqual(trailPoints(trail), [[35, 179.5], [35.0001, 179.5], [35, 180.3]]);
});

test('长轨迹保留全部有位置的照片，不再只播放128个样本点', () => {
  const photos = Array.from({ length: 750 }, (_, index) => photo(String(index),
    new Date(Date.UTC(2026, 0, index + 1)).toISOString(), 35, 100 + index * .002));
  const trail = photoTrail(photos);
  assert.equal(trail.length, 750);
  assert.equal(trail[0].photo.id, '0');
  assert.equal(trail.at(-1)?.photo.id, '749');
});

test('播放倍速保留相册长度的基础节奏，非法的保存值恢复为正常速度', () => {
  assert.equal(readPlaybackSpeed(null), 1);
  assert.equal(readPlaybackSpeed('3'), 1);
  assert.equal(readPlaybackSpeed('0.5'), 0.5);
  assert.equal(readPlaybackSpeed('4'), 4);
  assert.equal(playbackInterval(12, .5), 1520);
  assert.equal(playbackInterval(159, 1), 420);
  assert.equal(playbackInterval(159, 2), 210);
  assert.equal(playbackInterval(300, 4), 75);
});

test('未选日期时取相册完整拍摄日期，显式日历范围优先', () => {
  const old = photo('archive', '2019-01-01T09:00:00Z', 31, 121);
  const visible = [photo('new', '2026-12-15T23:55:00Z', 31, 121),
    photo('late', '2026-12-16T00:10:00Z', 31.03, 121)];
  assert.deepEqual(playbackDates(null, [...visible, old]), [Date.UTC(2019, 0, 1), Date.UTC(2026, 11, 17) - 1]);
  assert.deepEqual(playbackDates([10, 20], visible), [10, 20]);
  assert.deepEqual(playbackDates(null, []), null);
});

test('同城近距离拍摄连续连接，跨城市长距离重新起线', () => {
  const stops = photoTrail([
    photo('start', '2026-12-16T09:00:00Z', 31.20, 121.42),
    photo('near', '2026-12-16T09:08:00Z', 31.21, 121.43),
    photo('later', '2026-12-16T17:35:00Z', 31.28, 121.52),
    photo('other-city', '2026-12-16T18:13:00Z', 30.28, 120.15),
  ]);
  assert.deepEqual(trailBreaks(stops), [3]);
});

test('离线地点同时按中英文别名查找，并优先匹配完整城市名', () => {
  const cities: Parameters<typeof matchCities>[1] = [
    ['上海', 'Shanghai|上海市', 'China', 31.2, 121.4, 10_000_000],
    ['上海郊区', '', 'China', 31, 121, 20_000_000],
    ['巴黎', 'Páris', 'France', 48.85, 2.35, 8_000_000],
  ];
  assert.deepEqual(matchCities('上海', cities).map(city => city.name), ['上海', '上海郊区']);
  assert.equal(matchCities('上海市', cities)[0]?.coordinateSystem, 'wgs84');
  assert.equal(matchCities('paris', cities)[0]?.name, '巴黎');
});

test('大相册路线逐块传输，保留跨块断点及日期变更线包围范围', () => {
  const points = Array.from({ length: 300 }, (_, i): [number, number] => [30 + i * .0001, 179.85 + i * .001]);
  const route = { id: 8, points, breaks: [12, 127, 128, 140, 256, 299] };
  const first = trailChunk(route, 0), second = trailChunk(route, 128), third = trailChunk(route, 256);
  assert.equal(first.total, 300);
  assert.equal(first.points.length, 128);
  assert.deepEqual(first.breaks, [12, 127]);
  assert.equal(first.reset, true);
  assert.ok(first.extent!.west > first.extent!.east);
  assert.equal(second.reset, undefined);
  assert.deepEqual(second.breaks, [128, 140]);
  assert.deepEqual(third.breaks, [256, 299]);
  assert.equal(third.points.length, 44);
  assert.equal(nativeTrailExtent([[0, -180], [0, 180]]).west, -180);
  assert.equal(nativeTrailExtent([[0, -180], [0, 180]]).east, 180);
  assert.ok([first,second,third].every(chunk => Buffer.from(JSON.stringify(chunk)).toString('base64url').length < 32000));
});

test('大跨度拖动使用较大路线块仍低于本机桥接限制，保留全部断点', () => {
  const points = Array.from({length: 50_000}, (_, i): [number, number] => [-89.999999 + i * .000001, -179.999999 + i * .000001]);
  const breaks = points.map((_, i) => i).slice(1);
  const route = {id: 42, points, breaks};
  const chunks = [trailChunk(route, 0, MAX_TRAIL_CHUNK_SIZE), trailChunk(route, 48_640, MAX_TRAIL_CHUNK_SIZE)];
  for (const chunk of chunks) {
    assert.equal(chunk.points.length, 512);
    assert.deepEqual(chunk.breaks, breaks.filter(i => i >= chunk.start && i < chunk.start + 512));
    assert.ok(Buffer.from(JSON.stringify({...chunk, instance:123456, sequence:123456})).toString('base64url').length < 32000);
  }
});

test('道路几何重新准备时首块和后续块保留同一个逻辑行程标识', () => {
  const points = Array.from({length: 150}, (_, index): [number, number] => [30 + index / 10_000, 120]);
  const before = trailChunk({ id: 10, tripId: 10, points, breaks: [] }, 0);
  const after = trailChunk({ id: 11, tripId: 10, points, breaks: [] }, 0);
  const later = trailChunk({ id: 11, tripId: 10, points, breaks: [] }, 128);
  assert.equal(before.tripId, 10);
  assert.equal(after.tripId, before.tripId);
  assert.equal(later.tripId, before.tripId);
  assert.notEqual(after.route, before.route);
  assert.equal(after.reset, true);
});

test('原生路线块按字节收缩并携带有界路网几何与跨城图标', () => {
  const points = Array.from({length: 600}, (_, index): [number, number] => [30 + index / 10_000, 120 + index / 10_000]);
  const geometry = Array.from({length: 400}, (_, index): [number, number] => [30 + index / 100_000, 120 + index / 100_000]);
  const edges = points.slice(1).map((_, index) => ({
    index: index + 1,
    key: `edge-${index}`,
    kind: index % 2 ? 'road' as const : 'transfer' as const,
    points: geometry,
    distanceMeters: 4321,
    emoji: index % 2 ? undefined : '✈️',
  }));
  const chunk = trailChunk({id: 9, points, breaks: [], edges}, 0, MAX_TRAIL_CHUNK_SIZE);
  assert.ok(chunk.points.length > 0 && chunk.points.length < MAX_TRAIL_CHUNK_SIZE);
  assert.ok(chunk.edges?.length);
  assert.ok(chunk.edges!.every(edge => edge.points.length <= 256));
  assert.ok(chunk.edges!.some(edge => edge.points.length === 256));
  assert.ok(chunk.edges!.every(edge => edge.points[0][0] === geometry[0][0]
    && edge.points.at(-1)![0] === geometry.at(-1)![0]));
  assert.ok(chunk.edges!.every(edge => edge.distanceMeters === 4321));
  assert.ok(chunk.edges!.some(edge => edge.kind === 'transfer' && edge.emoji === '✈️'));
  assert.ok(Buffer.from(JSON.stringify({...chunk, instance: 123456, sequence: 123456})).toString('base64url').length < 32000);
});
