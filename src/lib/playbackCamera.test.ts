import test from 'node:test';
import assert from 'node:assert/strict';
import { groundSpanAtZoom, playbackCameraFrames, zoomForGroundSpan } from '../../android/web/playbackCamera.ts';
import type { RouteCoordinate, TripEdge } from '../../android/web/roadRoutes.ts';
import { trailChunk } from '../../android/web/trailTransport.ts';

function edgesFor(points: RouteCoordinate[], transfers: readonly number[] = []): TripEdge[] {
  return points.slice(1).map((point, index) => ({ index: index + 1, key: String(index),
    kind: transfers.includes(index + 1) ? 'transfer' : 'local', points: [points[index], point] }));
}

test('多城市回放使用每段实际照片密度，密集地点采用市内细节而非全程总览', () => {
  const points: RouteCoordinate[] = [
    [31.2184, 121.43456], [31.219, 121.4346], [31.2195, 121.435], [31.22, 121.435],
    [39.9, 116.4], [39.98, 116.5], [40.04, 116.62],
    [23.12, 113.25],
  ];
  const edges = edgesFor(points, [4, 7]);
  const frames = playbackCameraFrames(points, edges, [4, 7]);
  assert.deepEqual(frames.map(frame => frame.cameraScene), [0, 0, 0, 0, 1, 1, 1, 2]);
  assert.ok(frames.slice(0, 4).every(frame => frame.cameraSpanMeters < 1_200));
  assert.ok(frames.slice(4, 7).every(frame => frame.cameraSpanMeters > 10_000));
  assert.equal(frames[7].cameraSpanMeters, 1_800);
  const first = trailChunk({ id: 1, points, breaks: [4, 7], edges, ...frames[0] }, 0);
  assert.equal(first.cameraSpanMeters, frames[0].cameraSpanMeters);
  assert.equal(first.cameraScene, 0);
  const following = trailChunk({ id: 1, points, breaks: [4, 7], edges, ...frames[4] }, 4);
  assert.equal('cameraSpanMeters' in following, false, '非重置准备包不改变正在播放的镜头');
  assert.equal('cameraSpanMeters' in trailChunk({ id: 1, points, breaks: [], edges }, 0), false);
});

test('同城市两处密集街区保持各自详细尺度，旧距离分段不改变已分类的场景', () => {
  const points: RouteCoordinate[] = [
    ...Array.from({ length: 12 }, (_, i): RouteCoordinate => [31.2 + i * .00005, 121.4]),
    ...Array.from({ length: 12 }, (_, i): RouteCoordinate => [31.35 + i * .00005, 121.5]),
  ];
  const frames = playbackCameraFrames(points, edgesFor(points), [12]);
  assert.ok(frames.every(frame => frame.cameraScene === 0 && frame.cameraSpanMeters < 1_000));
  assert.ok(frames.every(frame => frame.cameraSpanMeters >= 260));
});

test('同城行程回到较早的街区时按附近实际照片分布取景', () => {
  const points: RouteCoordinate[] = [
    ...Array.from({ length: 16 }, (_, i): RouteCoordinate => [31.2 + i * .00004, 121.4]),
    ...Array.from({ length: 30 }, (_, i): RouteCoordinate => [31.35 + i * .00005, 121.5]),
    [31.2, 121.4],
  ];
  const frames = playbackCameraFrames(points, edgesFor(points));
  assert.equal(frames.at(-1)?.cameraScene, 0);
  assert.ok(frames.at(-1)!.cameraSpanMeters < 1_000);
});

test('换日线附近照片以实际距离估算，手动放大倍率跨城市和纬度仍可保持', () => {
  const points: RouteCoordinate[] = [[10, 179.99], [10, 180.01], [10.001, 180.02]];
  const frames = playbackCameraFrames(points, edgesFor(points));
  assert.ok(frames.every(frame => frame.cameraSpanMeters > 1_000 && frame.cameraSpanMeters < 20_000));
  const span = frames[0].cameraSpanMeters;
  const width = 400;
  const autoZoom = zoomForGroundSpan(10, width, span);
  const userScale = groundSpanAtZoom(10, width, autoZoom + 2) / span;
  assert.ok(Math.abs(userScale - .25) < 1e-10);
  const destinationSpan = 12_000;
  const destinationZoom = zoomForGroundSpan(65, width, destinationSpan * userScale);
  assert.ok(Math.abs(groundSpanAtZoom(65, width, destinationZoom) / destinationSpan - .25) < 1e-10);
});

test('没有照片、同一位置重复照片以及远距单点都生成稳定有界尺度', () => {
  assert.deepEqual(playbackCameraFrames([]), []);
  assert.deepEqual(playbackCameraFrames([[31, 121]]), [{ cameraScene: 0, cameraSpanMeters: 1_800 }]);
  const repeated: RouteCoordinate[] = Array.from({length: 30}, () => [31, 121]);
  assert.ok(playbackCameraFrames(repeated).every(frame => frame.cameraSpanMeters === 260));
  assert.ok(playbackCameraFrames([[0, 0], [20, 20]]).every(frame => frame.cameraSpanMeters <= 60_000));
});
