import assert from 'node:assert/strict';
import test from 'node:test';
import {
  encodeWidgetPlaces,
  parseWidgetOpenRequest,
  resolveWidgetTimeRange,
  summarizeWidgetPlaces,
  widgetBoundsView,
} from '../../android/web/widgetSync.ts';
import type { GeoAlbum } from '../../android/web/geoAlbums.ts';
import type { Photo } from '../data.ts';

const photo = (id: string, lat?: number, lng?: number): Photo => ({
  id, albumId: 'all', src: '', thumbnail: '', title: id, location: '', takenAt: '2026-05-01T10:00:00Z',
  lat, lng, source: 'local',
});

test('地点相册可汇总为带缓冲边界的桌面小组件地区列表', () => {
  const albums: GeoAlbum[] = [
    {
      id: 'city:kyoto',
      name: '京都',
      level: 'city',
      photos: [photo('1', 35.0, 135.7), photo('2', 35.1, 135.8)],
    },
    {
      id: 'city:empty',
      name: '无坐标',
      level: 'city',
      photos: [photo('3')],
    },
  ];
  const places = summarizeWidgetPlaces(albums);
  assert.equal(places.length, 1);
  assert.equal(places[0].name, '京都');
  assert.ok(places[0].south < 35.0 && places[0].north > 35.1);
  assert.ok(places[0].west < 135.7 && places[0].east > 135.8);
  const encoded = encodeWidgetPlaces(places);
  assert.ok(encoded.length > 0 && !encoded.includes('+') && !encoded.includes('/'));
  assert.equal(Buffer.from(encodeWidgetPlaces([]), 'base64url').toString(), '[]');
});

test('地点汇总使用跨日期线的最小环绕范围并排除非法坐标', () => {
  const albums: GeoAlbum[] = [{
    id: 'region:dateline', name: '日期线', level: 'region',
    photos: [
      photo('east', 10, 179.8),
      photo('west', 11, -179.7),
      photo('invalid-lat', 91, 0),
      photo('invalid-lng', 0, 181),
      photo('non-finite', Number.NaN, 0),
    ],
  }];
  const [place] = summarizeWidgetPlaces(albums);
  assert.ok(place.west > place.east);
  assert.ok(widgetBoundsView(place).span < 2);
  assert.ok(place.south < 10 && place.north > 11);

  const [polar] = summarizeWidgetPlaces([{
    id: 'region:polar', name: '极地', level: 'region', photos: [photo('north-pole', 90, 20)],
  }]);
  assert.equal(polar.south, 85);
  assert.equal(polar.north, 85);
  assert.deepEqual(summarizeWidgetPlaces([{
    id: 'region:invalid', name: '非法', level: 'region', photos: [photo('outside', -90.1, 0)],
  }]), []);
});

test('小组件打开参数与时间范围解析支持指定年份、近30天、全部与区域边界', () => {
  const parsed = parseWidgetOpenRequest({
    period: 'year:2024',
    mode: 'both',
    albumId: 'dcim',
    placeName: '京都',
    bounds: { south: 34.9, west: 135.6, north: 35.2, east: 135.9 },
  });
  assert.deepEqual(parsed, {
    period: 'year:2024',
    mode: 'both',
    albumId: 'dcim',
    placeName: '京都',
    bounds: { south: 34.9, west: 135.6, north: 35.2, east: 135.9 },
  });
  assert.deepEqual(resolveWidgetTimeRange('year:2024'), [
    Date.UTC(2024, 0, 1),
    Date.UTC(2025, 0, 1) - 1,
  ]);
  assert.equal(resolveWidgetTimeRange('all'), null);
  const recent = resolveWidgetTimeRange('recent30', new Date('2026-06-15T00:00:00Z'));
  assert.ok(recent);
});

test('近30天把原生时间范围的两端分别转换成本地墙上时间', () => {
  const previous = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const end = new Date('2026-03-20T12:00:00Z').getTime();
    const start = end - 30 * 86_400_000;
    assert.deepEqual(resolveWidgetTimeRange('recent30', new Date(end)), [
      start - new Date(start).getTimezoneOffset() * 60_000,
      end - new Date(end).getTimezoneOffset() * 60_000,
    ]);
    assert.notEqual(new Date(start).getTimezoneOffset(), new Date(end).getTimezoneOffset());
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('小组件边界拒绝越界与非有限值，并正确计算跨日期线视图', () => {
  for (const bounds of [
    { south: -91, west: 0, north: 10, east: 20 },
    { south: 0, west: -181, north: 10, east: 20 },
    { south: 0, west: 0, north: 10, east: Number.POSITIVE_INFINITY },
  ]) {
    assert.equal(parseWidgetOpenRequest({ period: 'all', bounds })?.bounds, undefined);
  }
  const crossing = parseWidgetOpenRequest({
    period: 'all', bounds: { south: -10, west: 170, north: 10, east: -170 },
  })?.bounds;
  assert.ok(crossing);
  assert.deepEqual(widgetBoundsView(crossing), { lat: 0, lng: -180, span: 20 });
});

test('小组件保留原生报告的失效地区，未配置地区仍然合法', () => {
  assert.equal(parseWidgetOpenRequest({ period: 'all' })?.invalidPlace, undefined);
  assert.equal(parseWidgetOpenRequest({ period: 'all', invalidPlace: true })?.invalidPlace, true);
  assert.equal(parseWidgetOpenRequest({ period: 'all', placeId: 'city:missing' })?.invalidPlace, true);
  assert.equal(parseWidgetOpenRequest({ period: 'all', placeId: 'all' })?.invalidPlace, undefined);
  assert.equal(parseWidgetOpenRequest({
    period: 'all', placeId: 'city:valid', bounds: { south: 30, west: 120, north: 31, east: 121 },
  })?.invalidPlace, undefined);
});

test('小组件可单独传递小窗视角和播放操作，地区筛选仍使用所选区域', () => {
  const bounds = { south: 30, west: 120, north: 32, east: 122 };
  const viewBounds = { south: 18, west: 73, north: 54, east: 135 };
  const input = { period: 'all', mode: 'both', placeId: 'city:shanghai', bounds, viewBounds };
  const request = parseWidgetOpenRequest({ ...input, autoplay: false });
  assert.deepEqual(request?.bounds, bounds);
  assert.deepEqual(request?.viewBounds, viewBounds);
  assert.equal(request?.autoplay, false);
  assert.equal(parseWidgetOpenRequest({ ...input, mode: 'heat', autoplay: true })?.autoplay, true);
  assert.equal(parseWidgetOpenRequest({ ...input, viewBounds: { ...viewBounds, east: 190 } })?.viewBounds, undefined);
  assert.equal(parseWidgetOpenRequest({ ...input, bounds: undefined })?.invalidPlace, true);
});
