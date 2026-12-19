import assert from 'node:assert/strict';
import test from 'node:test';
import type { Photo } from '../data.ts';
import { captureLight, capturePeriod, sunriseAndSunset, SUN_ARC, sunArcPoint } from '../../android/web/captureLight.ts';
import { estimateFromReferences, estimatePhotoLocations } from '../../android/web/photoLocationEstimates.ts';
import { contextWeatherTarget } from '../../android/web/weatherDisplay.ts';

const photo = (id: string, wall: string, lat?: number, lng?: number, group = 'camera'): Photo => ({
  id, albumId: 'local', src: '', thumbnail: '', title: id, location: '', source: 'local', captureGroup: group,
  capturedAtMs: Date.parse(wall), takenAt: wall, timeSource: 'media', gpsStatus: lat === undefined ? 'no-gps' : 'gps', lat, lng,
});

test('回放按拍摄地时钟与对应日期的日落判断时段', () => {
  const sun = sunriseAndSunset('2026-12-18', 31.23, 121.47, 'Asia/Shanghai');
  assert.ok(sun && sun.sunrise > 6 * 60 + 35 && sun.sunrise < 7 * 60 + 5, JSON.stringify(sun));
  assert.ok(sun.sunset > 16 * 60 + 40 && sun.sunset < 17 * 60 + 5, JSON.stringify(sun));
  assert.equal(sunArcPoint(sun.sunrise, sun).y, SUN_ARC.horizon);
  assert.equal(sunArcPoint(sun.sunset, sun).y, SUN_ARC.horizon);
  assert.equal(captureLight(photo('dusk', '2026-12-18T08:50:00Z', 31.23, 121.47))?.period, '傍晚');
  assert.equal(capturePeriod(150), '凌晨');
  assert.equal(capturePeriod(900), '下午');
  assert.equal(capturePeriod(1230), '晚上');
  assert.equal(sunriseAndSunset('2026-12-18', 87, 15, 'Europe/Oslo'), undefined);
});

test('近时段位置优先同相册、冲突时跳过、推测点不进入天气队列', () => {
  const before = photo('before', '2025-10-01T10:00:00+08:00', 31.21, 121.45);
  const after = photo('after', '2025-10-01T10:10:00+08:00', 31.22, 121.46);
  const unknown = photo('unknown', '2025-10-01T10:03:00+08:00');
  const other = photo('other', '2025-10-01T10:03:00+08:00', undefined, undefined, 'screenshots');
  const unavailable = { ...unknown, id: 'pending', metadataPending: true };
  const estimates = estimatePhotoLocations([after, before, unknown, other, unavailable]);
  assert.equal(estimates.size, 1);
  const estimate = estimates.get(unknown.id)!;
  assert.equal(estimate.positionEstimated, true);
  assert.deepEqual([estimate.lat, estimate.lng], [before.lat, before.lng]);
  assert.equal(unknown.lat, undefined);
  assert.equal(contextWeatherTarget(estimate), undefined);
  assert.equal(estimatePhotoLocations([before, { ...after, lat: 33 }, unknown]).size, 0);
});

test('缺少拍摄时间的无定位照片能参考短时间内位置一致的相机照片', () => {
  const a = photo('a', '2025-10-01T10:00:00+08:00', 31.23, 121.47);
  const b = photo('b', '2025-10-01T10:06:00+08:00', 31.231, 121.471);
  const screenshot = { ...photo('screen', '2025-10-01T10:04:00+08:00', undefined, undefined, 'screenshots'),
    capturedAtMs: undefined, indexedAtMs: Date.parse('2025-10-01T10:04:00+08:00'), timeSource: 'file' as const };
  assert.equal(estimatePhotoLocations([a, b, screenshot]).get(screenshot.id)?.positionEstimated, true);
  assert.equal(estimatePhotoLocations([a, { ...b, lng: 123 }, screenshot]).size, 0);
  assert.equal(estimatePhotoLocations([a, b, { ...screenshot, gpsStatus: 'denied' }]).size, 0);
});

test('标记可借用其他已授权相册的邻近定位，参考点冲突时保留原状态', () => {
  const screenshot = { ...photo('image', '2026-12-19T10:10:00+08:00', undefined, undefined, 'screenshots'),
    gpsStatus: 'error' as const, capturedAtMs: undefined, indexedAtMs: Date.parse('2026-12-19T10:10:00+08:00') };
  const near = { time: Date.parse('2026-12-19T10:04:00+08:00'), lat: 31.23, lng: 121.47 };
  assert.equal(estimateFromReferences(screenshot, [near])?.positionEstimated, true);
  assert.equal(estimateFromReferences(screenshot, [near, { time: near.time + 9 * 60_000, lat: 39.9, lng: 116.39 }]), undefined);
  assert.equal(estimateFromReferences({ ...screenshot, gpsStatus: 'denied' }, [near]), undefined);
});
