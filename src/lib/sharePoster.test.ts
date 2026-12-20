import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { MAX_POSTER_ROUTE_POINTS, activePosterPhotoIndex, buildSharePosterModel, encodeAnimatedGif, nativePosterFrameCovers, nativePosterTransition, normalizeCitySummary, normalizeLongitude, planPosterMapKeyframes, posterFramePhoto, posterMapLayout, posterPlaybackPhotos, prepareAnimationMap, projectNativePosterPoints, projectPosterRoute, recommendedPosterDuration, sharePosterCamera } from '../../android/web/sharePoster.ts';
import type { PosterMapFrame } from '../../android/web/posterMapCapture.ts';
import { readMapTextPreferences } from '../../android/web/mapText.ts';
import { createCityIndex } from '../../android/web/geoAlbums.ts';
import { prepareShareReadouts, type ShareReadoutSettings } from '../../android/web/sharePosterContext.ts';

const photo = (id: string, takenAt: string, lat?: number, lng?: number, location = ''): Photo => ({
  id, albumId: 'trip', src: '', thumbnail: '', title: id, location, takenAt, lat, lng, source: 'local',
});

test('海报模型限制文案、城市排序并按时间生成脱敏路线', () => {
  const photos = [
    photo('late', '2026-02-02T10:00:00+08:00', 31.239, 121.501, '上海'),
    photo('early', '2026-01-01T10:00:00+08:00', 39.904, 116.407, '北京'),
    photo('more', '2026-01-02T10:00:00+08:00', 39.91, 116.41, '北京'),
    photo('none', 'not-a-date', undefined, undefined, ''),
  ];
  const model = buildSharePosterModel(photos, { type: 'route', template: 'atlas', title: '旅'.repeat(60), subtitle: '副'.repeat(100), keywords: ['远方', '远方', '城市'], includePreciseLocation: false, includeCityNames: false,
    citySummary: [{ name: '北京', count: 2 }, { name: '31.239,121.501', count: 1 }] });
  assert.equal(model.spec.title.length, 40);
  assert.equal(model.spec.subtitle.length, 80);
  assert.deepEqual(model.spec.keywords, ['远方', '城市']);
  assert.deepEqual(model.cityCounts, []);
  assert.deepEqual(model.points.map(point => point.time), [...model.points.map(point => point.time)].sort((a, b) => a - b));
  assert.equal(model.points.at(-1)?.startsSegment, true);
  assert.equal(model.points.length, 2, '同一概略网格内的连续照片应折叠');
  assert.ok(model.points.every(point => point.label === '' && point.lat === Math.round(point.lat)));
});

test('路线投影处理日期变更线并始终落在海报边界内', () => {
  const model = buildSharePosterModel([
    photo('west', '2026-01-01', 10, 179, 'A'), photo('east', '2026-01-02', 11, -179, 'B'),
  ], { type: 'route', template: 'night', title: '跨海', includePreciseLocation: true });
  assert.ok(Math.abs(model.points[1].lng - model.points[0].lng) < 5);
  const projected = projectPosterRoute(model.points, 300, 180, 12);
  assert.ok(projected.every(point => point.x >= 12 && point.x <= 288 && point.y >= 12 && point.y <= 168));
  assert.equal(normalizeLongitude(181), -179);
  assert.deepEqual(projectPosterRoute([{ lat: 20, lng: 30 }], 300, 180, 12), [{ x: 150, y: 90 }]);
});

test('城市摘要拒绝坐标和状态占位，五万照片计数不被截断', () => {
  const many = Array.from({ length: 50_100 }, (_, index) => photo(String(index), '2026-01-01', 1, 1, index < 50_000 ? '杭州' : '不应读取'));
  assert.deepEqual(normalizeCitySummary([{ name: '杭州', count: 5 }, { name: '31.2, 121.5', count: 9 }, { name: '待解析', count: 3 }]), [{ label: '杭州', count: 5 }]);
  const large = buildSharePosterModel(many, { type: 'year', template: 'atlas', title: '年度', includeRoute: true, includeCityNames: true, citySummary: [{ name: '杭州', count: 50_100 }] });
  assert.equal(large.photoCount, 50_100);
  assert.equal(large.monthCounts[0], 50_100);
  assert.deepEqual(large.cityCounts, [{ label: '杭州', count: 50_100 }]);
  const allCities = normalizeCitySummary(Array.from({ length: 15 }, (_, index) => ({ name: `城市${index}`, count: 1 })));
  assert.equal(allCities.length, 15, '城市总数不能被展示 Top N 截断');
  const hidden = buildSharePosterModel(many.slice(0, 1), { type: 'city', template: 'atlas', title: '城市', includeRoute: false, includeCityNames: true, citySummary: [{ name: '杭州', count: 1 }] });
  assert.deepEqual(hidden.cityCounts, []);
  const empty = buildSharePosterModel([], { type: 'memory', template: 'journal', title: '' });
  assert.equal(empty.photoCount, 0);
  assert.equal(empty.dateLabel, '未记录日期');
});

test('GIF89a 编码产生多个真实图像帧和循环扩展', () => {
  const first = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]);
  const second = new Uint8ClampedArray([0, 0, 255, 255, 0, 255, 0, 255]);
  const gif = encodeAnimatedGif(2, 1, [first, second], 12);
  assert.equal(new TextDecoder().decode(gif.subarray(0, 6)), 'GIF89a');
  assert.ok(new TextDecoder().decode(gif).includes('NETSCAPE2.0'));
  assert.equal([...gif].filter((value, index) => value === 0x2c && index > 780).length, 2);
  assert.equal(gif.at(-1), 0x3b);
  assert.ok(gif.length > 800);
});

test('海报按相机日期统计午夜边界，避免当前设备时区重复偏移', () => {
  const model = buildSharePosterModel([
    photo('one', '2025-12-31T23:40:00Z'), photo('two', '2025-12-31T23:50:00Z'),
  ], { type: 'year', template: 'journal', title: '2025' });
  assert.equal(model.yearLabel, '2025');
  assert.equal(model.monthCounts[11], 2);
  assert.equal(model.dateLabel, '2025/12/31');
});

test('海报支持自定义封面/轮播照片、缩放倍数、热力图层与轨迹开关', () => {
  const photos = [
    { ...photo('a', '2026-01-01', 30, 120), thumbnail: 'thumb/a' },
    { ...photo('b', '2026-01-02', 32, 122), thumbnail: 'thumb/b' },
    { ...photo('c', '2026-01-03', 34, 124), thumbnail: 'thumb/c' },
  ];
  const model = buildSharePosterModel(photos, {
    type: 'route',
    template: 'atlas',
    title: '自选行程',
    selectedPhotoIds: ['c', 'a', 'missing'],
    mapLayerMode: 'both',
    showTrailLine: false,
    mapZoomScale: 2,
  });
  assert.deepEqual(model.coverPhotos.map(item => item.id), ['c', 'a']);
  assert.equal(model.spec.mapLayerMode, 'both');
  assert.equal(model.spec.showTrailLine, false);
  assert.equal(model.spec.mapZoomScale, 2);

  const baseProjected = projectPosterRoute(model.points, 300, 300, 20, 1);
  const zoomedProjected = projectPosterRoute(model.points, 300, 300, 20, 2);
  assert.notDeepEqual(zoomedProjected, baseProjected, '放大倍率应改变路线视角');
  assert.ok(zoomedProjected.some(point => point.x >= 20 && point.x <= 280 && point.y >= 20 && point.y <= 280),
    '放大后至少保留一个真实路线点，不能只剩空底图');
});

test('四倍放大锚定真实路线点，明确自选失效时不回退泄露其他照片', () => {
  const photos = [
    { ...photo('first', '2026-01-01', 10, 10), thumbnail: 'thumb/first' },
    { ...photo('last', '2026-01-02', 40, 100), thumbnail: 'thumb/last' },
  ];
  const model = buildSharePosterModel(photos, {
    type: 'route', template: 'atlas', title: '放大路线', mapZoomScale: 4,
    selectedPhotoIds: ['removed-photo'],
  });
  const projected = projectPosterRoute(model.points, 300, 180, 12, 4);
  assert.ok(projected.some(point => point.x >= 12 && point.x <= 288 && point.y >= 12 && point.y <= 168));
  assert.deepEqual(model.coverPhotos, [], '明确选择不能在 ID 失效后回退到未选择照片');

  const automatic = buildSharePosterModel(photos, { type: 'route', template: 'atlas', title: '自动选片' });
  assert.deepEqual(automatic.coverPhotos.map(item => item.id), ['first', 'last']);
});

test('地图优先布局占主体，精确位置与城市名称默认开启且可分别关闭', () => {
  const photos = [{ ...photo('a', '2026-01-01', 31.2184, 121.43456), thumbnail: 'thumb/a' }];
  const model = buildSharePosterModel(photos, {
    type: 'route', template: 'atlas', title: '上海', citySummary: [{ name: '上海', count: 1 }],
  });
  assert.equal(model.spec.includePreciseLocation, true);
  assert.equal(model.spec.includeCityNames, true);
  assert.deepEqual(model.cityCounts, [{ label: '上海', count: 1 }]);
  assert.equal(model.points[0].lat, 31.2184);
  const rect = posterMapLayout(model);
  assert.ok(rect);
  assert.deepEqual([model.spec.width, model.spec.height], [1080, 1920]);
  const contentHeight = model.spec.height - 48 - 46 - (1080 * 0.075 + 175);
  assert.ok(rect.height >= contentHeight * 0.66 && rect.height <= contentHeight * 0.75);
  assert.equal(rect.y, 1080 * 0.075 + 175, '地图应先于照片');
  const mapOnly = posterMapLayout(buildSharePosterModel(photos, {
    type: 'route', template: 'atlas', title: '仅地图', includePhotos: false,
  }))!;
  assert.ok(model.spec.height - (mapOnly.y + mapOnly.height) <= 130, '仅地图时应扩大地图并收紧下方留白');

  const privateModel = buildSharePosterModel(photos, {
    type: 'route', template: 'atlas', title: '不公开位置', includePreciseLocation: false, includeCityNames: false,
    citySummary: [{ name: '上海', count: 1 }],
  });
  assert.equal(privateModel.points[0].lat, 31);
  assert.deepEqual(privateModel.cityCounts, []);
});

test('回顾海报为城市排行预留独立行，隐藏城市后可扩大地图', () => {
  const photos = [photo('spring', '2020-04-02', 31.22, 121.47), photo('winter', '2026-12-15', 31.22, 121.47)];
  const spec = { type: 'year', template: 'journal', title: '这些年，走过的时光', includePhotos: false,
    citySummary: [{ name: '上海', count: 2 }] } as const;
  const recap = buildSharePosterModel(photos, spec);
  const hidden = buildSharePosterModel(photos, { ...spec, includeCityNames: false });
  const withCities = posterMapLayout(recap)!;
  const withoutCities = posterMapLayout(hidden)!;
  assert.equal(withCities.y, withoutCities.y);
  assert.equal(withoutCities.height - withCities.height, 54);
  assert.deepEqual(hidden.cityCounts, []);
});

test('固定相机不随动画改变，自动跟随与地图缩放使用统一相机模型', () => {
  const photos = [photo('a', '2026-01-01', 30, 120), photo('b', '2026-01-02', 40, 130)];
  const fixed = buildSharePosterModel(photos, {
    type: 'route', template: 'night', title: '固定', cameraMode: 'fixed', initialView: 'start', mapZoomScale: 8,
  });
  const rect = posterMapLayout(fixed)!;
  assert.equal(fixed.spec.mapZoomScale, 8);
  assert.deepEqual(sharePosterCamera(fixed, rect, 0), sharePosterCamera(fixed, rect, 1));

  const follow = buildSharePosterModel(photos, {
    type: 'route', template: 'night', title: '跟随', cameraMode: 'follow', initialView: 'overview', mapZoomScale: 2,
  });
  assert.notDeepEqual(sharePosterCamera(follow, rect, 0), sharePosterCamera(follow, rect, 1));
  const current = buildSharePosterModel(photos, {
    type: 'route', template: 'night', title: '当前视角', cameraMode: 'fixed', initialView: 'current',
    initialBounds: { south: 30, west: 120, north: 31, east: 121 }, mapCenter: { lat: 30.5, lng: 120.5 },
  });
  const camera = sharePosterCamera(current, rect);
  assert.equal(camera.lat, 30.5);
  assert.equal(camera.lng, 120.5);
});

test('原生地图关键帧有界且固定视角只截一次', () => {
  assert.deepEqual(planPosterMapKeyframes('fixed', 28), [0]);
  const short = planPosterMapKeyframes('follow', 7);
  const long = planPosterMapKeyframes('follow', 28);
  assert.equal(short[0], 0);
  assert.equal(short.at(-1), 1);
  assert.equal(long.length, 24, '长视频也不得无限累积原生截图');
  assert.ok(short.length < long.length);
});

test('原生截图投影按返回像素等比映射到海报地图区域', () => {
  const rect = { x: 81, y: 256, width: 918, height: 600 };
  assert.deepEqual(projectNativePosterPoints({
    width: 800, height: 400,
    points: [{ x: 0, y: 0 }, { x: 400, y: 200 }, { x: 800, y: 400 }],
  }, rect), [
    { x: 81, y: 256 }, { x: 540, y: 556 }, { x: 999, y: 856 },
  ]);
});

test('精确位置允许城区级放大，概略位置不允许放大泄露', () => {
  const precise = buildSharePosterModel([photo('p', '2026-01-01', 31.2, 121.5)], {
    type: 'route', template: 'atlas', title: '城区', mapZoomScale: 128,
  });
  const coarse = buildSharePosterModel([photo('c', '2026-01-01', 31.2, 121.5)], {
    type: 'route', template: 'atlas', title: '概略', includePreciseLocation: false, mapZoomScale: 128,
  });
  assert.equal(precise.spec.mapZoomScale, 128);
  assert.equal(coarse.spec.mapZoomScale, 1);
});

test('海报复用道路几何、跨城弧线和 Emoji，概略分享不携带精确边数据', () => {
  const photos = [
    { ...photo('a', '2026-01-01', 31, 121), thumbnail: 'a.jpg' },
    { ...photo('b', '2026-01-02', 39, 116), thumbnail: 'b.jpg' },
  ];
  const tripEdges = [{ index: 1, kind: 'transfer' as const, key: 'a-b', emoji: '✈️',
    points: [[31, 121], [36, 120], [39, 116]] as [number, number][] }];
  const exact = buildSharePosterModel(photos, { type: 'route', template: 'atlas', title: '跨城', tripEdges,
    photoDisplay: 'follow', bubbleStyle: { shape: 'rounded', size: 'large' } });
  assert.equal(exact.points.length, 3);
  assert.deepEqual([exact.points[0].lat, exact.points[0].lng], [31, 121]);
  assert.deepEqual([exact.points.at(-1)?.lat, exact.points.at(-1)?.lng], [39, 116]);
  assert.ok(exact.points.some(point => point.edgeKind === 'transfer' && point.emoji === '✈️'));
  assert.equal(exact.spec.showPhotoBubble, true);
  assert.equal(exact.spec.photoDisplay, 'follow');
  assert.deepEqual(exact.spec.bubbleStyle, { shape: 'rounded', size: 'large' });
  assert.equal(activePosterPhotoIndex(exact, 0), 0);
  assert.equal(activePosterPhotoIndex(exact, 1), 1);

  const coarse = buildSharePosterModel(photos, { type: 'route', template: 'atlas', title: '概略', tripEdges,
    includePreciseLocation: false, showPhotoBubble: false });
  assert.equal(coarse.spec.tripEdges.length, 0);
  assert.ok(coarse.points.every(point => point.edgeKind === undefined && point.emoji === undefined
    && point.lat === Math.round(point.lat) && point.lng === Math.round(point.lng)));
  assert.equal(coarse.spec.showPhotoBubble, false);
});

test('分享文字随回放照片更新，保留繁体、竖排和位置，导出开关彼此独立', () => {
  const first: Photo = { ...photo('first', '2025-10-01T12:00:00Z', 31.23, 121.47), timeSource: 'exif', capturedAtMs: Date.UTC(2025, 9, 1, 12) };
  const second: Photo = { ...photo('second', '2025-10-02T12:00:00Z', 31.3, 120.6), timeSource: 'exif', capturedAtMs: Date.UTC(2025, 9, 2, 12) };
  const cities = createCityIndex([
    ['上海', '', 'China', 31.23, 121.47, 25_000_000],
    ['苏州', '', 'Jiangsu · China', 31.3, 120.6, 5_000_000],
  ]);
  const model = buildSharePosterModel([second, first], { type: 'route', template: 'atlas', title: '回放' });
  assert.deepEqual(posterPlaybackPhotos(model), [first, second]);
  assert.equal(posterFramePhoto(model, 0), first);
  assert.equal(posterFramePhoto(model, 1), second);
  const openingPoster = buildSharePosterModel([second, first], { type: 'route', template: 'atlas', title: '回放', initialView: 'start' });
  assert.equal(posterFramePhoto(openingPoster), first);
  assert.equal(posterFramePhoto(openingPoster, 1), second);
  const preferences = readMapTextPreferences(JSON.stringify({ language: 'zh-Hant', dateSource: 'today',
    layouts: { holiday: { style: 'stamp', size: 29, x: 78, y: 13, vertical: true } } }));
  const settings: ShareReadoutSettings = {
    preferences, layers: { weather: true, holiday: true, date: true, place: true, sun: true }, festivalSelection: new Set(['国庆节']),
    weatherAvailable: true, weatherOpacity: .6, nativeMapDark: true,
  };
  const weather = new Map([[first.id, { kind: 'cloud' as const, label: '多云', temperature: '23℃', thermal: 'normal' as const }]]);
  const readouts = prepareShareReadouts(settings, settings.layers, weather, cities);
  const opening = readouts.forPhoto(posterFramePhoto(model, 0)!);
  assert.deepEqual(opening.text.find(row => row.layer === 'holiday'), {
    layer: 'holiday', style: 'stamp', size: 29, x: 78, y: 13, vertical: true, lines: ['國慶節'],
  });
  assert.deepEqual(opening.text.find(row => row.layer === 'weather')?.lines, ['23℃', '多雲']);
  assert.deepEqual(opening.text.find(row => row.layer === 'date')?.lines, ['2025年10月1日', '星期三', '農曆八月初十']);
  assert.deepEqual(opening.text.find(row => row.layer === 'place')?.lines, ['上海市']);
  const next = readouts.forPhoto(posterFramePhoto(model, 1)!);
  assert.ok(opening.text.find(row => row.layer === 'sun')?.sunArc);
  assert.deepEqual(next.text.map(row => row.layer), ['date', 'place', 'sun']);
  assert.equal(next.text[0].lines[0], '2025年10月2日');
  assert.deepEqual(next.text[1].lines, ['蘇州', '江蘇省']);
  for (const layer of ['weather', 'holiday', 'date', 'place', 'sun'] as const) {
    const hidden = prepareShareReadouts(settings, { ...settings.layers, [layer]: false }, weather, cities).forPhoto(first);
    assert.deepEqual(hidden.text.map(row => row.layer), ['weather', 'holiday', 'date', 'place', 'sun'].filter(value => value !== layer));
  }
});

test('超大相册路线保留首尾并严格符合原生投影点预算', () => {
  const photos = Array.from({ length: MAX_POSTER_ROUTE_POINTS + 77 }, (_, index) =>
    photo(String(index), new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), 20 + index / 10_000, 110 + index / 10_000));
  const model = buildSharePosterModel(photos, { type: 'route', template: 'night', title: '长路线' });
  assert.equal(model.points.length, MAX_POSTER_ROUTE_POINTS);
  assert.equal(model.points[0].photoId, '0');
  assert.equal(model.points.at(-1)?.photoId, String(photos.length - 1));
});

test('相机关键帧保留阶段边界，推荐时长可延长且上限有界', () => {
  const keyframes = planPosterMapKeyframes('follow', 12, 12, [0.2, 0.35, 0.72]);
  assert.ok([0, 0.2, 0.35, 0.72, 1].every(value => keyframes.includes(value)));
  const model = buildSharePosterModel([
    photo('a', '2026-01-01', 31, 121), photo('b', '2026-01-02', 39, 116), photo('c', '2026-01-03', 22, 114),
  ], { type: 'route', template: 'atlas', title: '镜头', mapZoomScale: 32 });
  const duration = recommendedPosterDuration(model, 2);
  assert.ok(duration >= 2 && duration <= 180);
});

test('高倍跨段相机在 SDK 关键帧之间连续缩放，并保持照片投影对齐', () => {
  const frame = (scale: number, x: number): PosterMapFrame => ({
    image: {} as ImageBitmap, width: 400, height: 300, points: [{ x, y: 150 }],
    center: { lat: 31, lng: 121 }, scale, approval: '', logo: { width: 60, height: 20 }, close() {},
  });
  const wide = frame(100, 210), close = frame(1600, 360);
  const rect = { x: 10, y: 20, width: 400, height: 300 };
  const half = nativePosterTransition(wide, close, rect, .5);
  assert.ok(half);
  assert.equal(half.covering.frame, wide);
  assert.ok(Math.abs(half.layers[0].width - 1600) < .001);
  const locations = half.layers.map(layer => layer.x + layer.frame.points[0].x / layer.frame.width * layer.width);
  assert.ok(Math.abs(locations[0] - locations[1]) < .001);
  assert.ok(Math.abs(locations[0] - 250) < .001);
});

test('底图留边支持等倍率平移，非重叠视野无法共用投影', () => {
  const frame = (lng: number): PosterMapFrame => ({
    image: {} as ImageBitmap, width: 500, height: 400,
    points: [{ x: 250 + (121 - lng) * 500, y: 200 }],
    center: { lat: 31, lng }, scale: 500, overscan: 1.25, approval: '', logo: { width: 60, height: 20 }, close() {},
  });
  const rect = { x: 10, y: 20, width: 400, height: 320 };
  const half = nativePosterTransition(frame(120.92), frame(121.08), rect, 0.5);
  assert.ok(half);
  for (const layer of half.layers) {
    const [point] = projectNativePosterPoints(layer.frame, layer);
    assert.ok(Math.abs(point.x - 210) < .001 && Math.abs(point.y - 180) < .001);
  }
  assert.equal(nativePosterTransition(frame(121), frame(122.5), rect, 0.5), undefined);
});

test('苹果地图复用留边截图时保持当前镜头，拒绝未覆盖的视角', () => {
  const rect = { x: 10, y: 20, width: 400, height: 320 };
  const frame: PosterMapFrame = {
    image: {} as ImageBitmap, width: 800, height: 640, points: [], center: { lat: 31, lng: 121 }, scale: 500,
    approval: 'Apple 地图', logo: { width: 800, height: 30 }, close() {},
  };
  const camera = { lat: 31, lng: 121.1, scale: 500, longitudeScale: 1 };
  assert.equal(nativePosterFrameCovers(frame, rect, camera), true);
  assert.equal(nativePosterFrameCovers(frame, rect, { ...camera, lng: 122 }), false);
});

test('苹果地图长路线截图连续失败仍使用已加载苹果地图生成并完成进度', async () => {
  const model = buildSharePosterModel([
    photo('start', '2026-01-01T08:00:00Z', 31.23, 121.47),
    photo('end', '2026-01-02T08:00:00Z', 31.1, 121.8),
  ], { type: 'route', template: 'atlas', title: '同城', cameraMode: 'follow', initialView: 'start' });
  const rect = posterMapLayout(model)!;
  const center = sharePosterCamera(model, rect, 0);
  let closed = 0;
  const preview: PosterMapFrame = {
    image: {} as ImageBitmap, width: rect.width, height: rect.height, center,
    scale: center.scale * center.longitudeScale, approval: 'Apple 地图', logo: { width: rect.width, height: 44 },
    points: [{ x: rect.width / 2, y: rect.height / 2 }, { x: 100_000, y: 100_000 }], close() { closed++; },
  };
  let attempts = 0, fallback = 0;
  const progress: [number, number][] = [];
  const map = prepareAnimationMap(model, {
    captureMap: { capture: async () => { attempts++; throw new Error('Apple snapshot unavailable'); } },
    nativeMapRecovery: { preview, onFallback: () => { fallback++; } },
    onMapProgress: (done, total) => progress.push([done, total]),
  }, 14);
  assert.equal((await map.frameAt(0)).frame, preview);
  assert.equal((await map.frameAt(.5)).frame, preview);
  assert.equal((await map.frameAt(1)).frame, preview);
  assert.equal(attempts, 2, '连续失败后停止附加抓图');
  assert.equal(fallback, 1, '主动提示一次使用已加载底图');
  assert.equal(progress[0][0], 0);
  assert.deepEqual(progress.at(-1), [progress[0][1], progress[0][1]]);
  map.close();
  assert.equal(closed, 0, '编辑器拥有借用的预览截图');
});

test('大量跨城路段仍保留真实最后一张照片，匹配道路保留中间几何', () => {
  const photos = Array.from({ length: 10 }, (_, index) =>
    photo(String(index), new Date(Date.UTC(2026, 0, index + 1)).toISOString(), 30 + index, 110 + index));
  const edges = photos.slice(1).map((current, index) => ({
    key: String(index), index: index + 1, kind: 'transfer' as const,
    points: [[photos[index].lat!, photos[index].lng!], [current.lat! - .4, current.lng! + .3], [current.lat!, current.lng!]] as [number, number][],
  }));
  const model = buildSharePosterModel(photos, { type: 'route', template: 'atlas', title: '跨城', tripEdges: edges });
  assert.equal(model.points.at(-1)?.photoId, '9');
  assert.equal(model.points.filter(point => point.photoId).length, photos.length);
  assert.ok(model.points.some(point => point.edgeKind === 'transfer' && !point.photoId));
});
