import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POSTER_MAX_ZOOM, buildPosterTimeline, posterCameraForView, posterRoutePosition, posterZoomLimit, projectPosterPoint, unprojectPosterPoint, unwrapPosterPoints,
  type PosterMapPoint,
} from '../../android/web/posterCamera.ts';

const WIDTH = 800, HEIGHT = 500;
const visible = (camera: ReturnType<typeof posterCameraForView>, point: PosterMapPoint) => {
  const projected = projectPosterPoint(camera, point, WIDTH, HEIGHT);
  return projected.x >= 0 && projected.x <= WIDTH && projected.y >= 0 && projected.y <= HEIGHT;
};

test('route timing gives a long jump enough frames while preserving exact endpoints', () => {
  const points = [
    { lat: 30, lng: 120 }, { lat: 30.01, lng: 120.01 },
    { lat: 45, lng: 10, startsSegment: true }, { lat: 45.01, lng: 10.01 },
  ];
  assert.equal(posterRoutePosition([], 0.5), 0);
  assert.equal(posterRoutePosition(points.slice(0, 1), 0.5), 0);
  assert.equal(posterRoutePosition(points, 0), 0);
  assert.equal(posterRoutePosition(points, 1), 3);
  const earlyJump = posterRoutePosition(points, 0.2);
  const lateJump = posterRoutePosition(points, 0.8);
  assert.ok(earlyJump > 1 && earlyJump < 2, `jump started too late: ${earlyJump}`);
  assert.ok(lateJump > 1 && lateJump < 2, `jump ended too early: ${lateJump}`);
  assert.ok(posterRoutePosition(points, 0.5001) > posterRoutePosition(points, 0.5), 'mapping must be continuous and increasing');
});

test('overview unwraps the date line instead of fitting almost the whole world', () => {
  const points = [{ lat: 10, lng: 179 }, { lat: 11, lng: -179 }, { lat: 12, lng: 178 }];
  const route = unwrapPosterPoints(points);
  assert.deepEqual(route.map(point => point.lng), [179, 181, 178]);
  const camera = posterCameraForView(points, WIDTH, HEIGHT);
  assert.ok(camera.lng > 175 && camera.lng < 185);
  assert.ok(camera.scale > 100, `unexpected world-scale camera: ${camera.scale}`);
  assert.ok(points.every(point => visible(camera, point)));
});

test('a single point is centered and projection round-trips through continuous longitude', () => {
  const point = { lat: 31.2, lng: 121.5 };
  const camera = posterCameraForView([point], WIDTH, HEIGHT, { initialView: 'start', zoom: 2 });
  assert.deepEqual(projectPosterPoint(camera, point, WIDTH, HEIGHT), { x: WIDTH / 2, y: HEIGHT / 2 });
  const source = { lat: 30.9, lng: 121.8 };
  const pixel = projectPosterPoint(camera, source, WIDTH, HEIGHT);
  const restored = unprojectPosterPoint(camera, pixel.x, pixel.y, WIDTH, HEIGHT);
  assert.ok(Math.abs(restored.lat - source.lat) < 1e-10);
  assert.ok(Math.abs(restored.lng - source.lng) < 1e-10);
});

test('fixed camera is identical for static and every animation progress', () => {
  const points = [{ lat: 20, lng: 100 }, { lat: 35, lng: 130 }];
  const options = { mode: 'fixed' as const, initialView: 'start' as const, zoom: 1.7 };
  const staticCamera = posterCameraForView(points, WIDTH, HEIGHT, options);
  assert.deepEqual(posterCameraForView(points, WIDTH, HEIGHT, { ...options, progress: 0 }), staticCamera);
  assert.deepEqual(posterCameraForView(points, WIDTH, HEIGHT, { ...options, progress: 0.5 }), staticCamera);
  assert.deepEqual(posterCameraForView(points, WIDTH, HEIGHT, { ...options, progress: 1 }), staticCamera);
});

test('follow starts with the requested view and ends centered on the last point', () => {
  const points = [{ lat: 10, lng: 100 }, { lat: 11, lng: 101 }, { lat: 12, lng: 102 }];
  const initial = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'overview' });
  assert.deepEqual(posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'overview', progress: 0 }), initial);
  const end = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'overview', progress: 1 });
  assert.equal(end.lat, 12);
  assert.equal(end.lng, 102);
  assert.ok(visible(end, points.at(-1)!));
});

test('long travel zooms out mid-jump and returns to detail without crossing the long way', () => {
  const points = [{ lat: 35, lng: 179 }, { lat: 36, lng: -150, startsSegment: true }];
  const start = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'start', progress: 0 });
  const middle = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'start', progress: 0.5 });
  const end = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'start', progress: 1 });
  assert.ok(middle.scale < start.scale / 5);
  assert.ok(middle.scale < end.scale / 5);
  assert.ok(middle.lng > 179 && middle.lng < 210, `camera took the long way: ${middle.lng}`);
  assert.ok(visible(middle, points[0]) && visible(middle, points[1]));
});

test('large user zoom keeps an overview anchor and cannot defeat the long-jump reveal', () => {
  const points = [{ lat: 10, lng: 10 }, { lat: 40, lng: 100, startsSegment: true }];
  const overview = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'fixed', zoom: 8 });
  assert.ok(points.some(point => visible(overview, point)), 'zoomed overview became an empty map');
  const middle = posterCameraForView(points, WIDTH, HEIGHT, {
    mode: 'follow', initialView: 'start', zoom: 8, progress: 0.5,
  });
  assert.ok(points.every(point => visible(middle, point)), 'long-jump reveal lost an endpoint');
});

test('nearby follow is smooth and keeps the current look-ahead position visible', () => {
  const points = [{ lat: 30, lng: 120 }, { lat: 30.1, lng: 120.15 }, { lat: 30.2, lng: 120.3 }];
  const before = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'start', progress: 0.49 });
  const after = posterCameraForView(points, WIDTH, HEIGHT, { mode: 'follow', initialView: 'start', progress: 0.51 });
  assert.ok(Math.abs(after.lat - before.lat) < 0.02);
  assert.ok(Math.abs(after.lng - before.lng) < 0.03);
  assert.ok(after.scale / before.scale > 0.9 && after.scale / before.scale < 1.1);
  assert.ok(visible(after, points[1]));
});

test('coarse mode ignores precise current bounds and center and retains about four degrees', () => {
  const points = [{ lat: 30, lng: 120 }, { lat: 30.2, lng: 120.2 }];
  const coarse = posterCameraForView(points, 800, 800, {
    initialView: 'current', precise: false, center: { lat: -50, lng: -80 },
    initialBounds: { south: -50.01, west: -80.01, north: -49.99, east: -79.99 }, zoom: 1,
  });
  assert.ok(coarse.lat > 29 && coarse.lng > 119);
  assert.ok(coarse.scale <= 168.000001, `coarse view was too precise: ${coarse.scale}`);
});

test('precise current view restores a date-line viewport and an explicitly dragged center', () => {
  const camera = posterCameraForView([{ lat: 10, lng: 179 }, { lat: 11, lng: -179 }], WIDTH, HEIGHT, {
    mode: 'fixed', initialView: 'current', precise: true,
    initialBounds: { south: 9, west: 178, north: 12, east: -178 },
    center: { lat: 10.5, lng: -179.5 },
  });
  assert.equal(camera.lat, 10.5);
  assert.equal(camera.lng, 180.5);
  assert.ok(camera.scale > 50);
  const wrapped = projectPosterPoint(camera, { lat: 10.5, lng: -179.5 }, WIDTH, HEIGHT);
  const continuous = projectPosterPoint(camera, { lat: 10.5, lng: 180.5 }, WIDTH, HEIGHT, false);
  assert.deepEqual(wrapped, continuous);
  assert.deepEqual(wrapped, { x: WIDTH / 2, y: HEIGHT / 2 });
});

test('a precise dragged center overrides every initial view without changing its zoom', () => {
  const points = [{ lat: 20, lng: 100 }, { lat: 30, lng: 120 }];
  for (const initialView of ['overview', 'start'] as const) {
    const automatic = posterCameraForView(points, WIDTH, HEIGHT, { initialView });
    const dragged = posterCameraForView(points, WIDTH, HEIGHT, {
      initialView, center: { lat: 25, lng: 110 }, precise: true,
    });
    assert.equal(dragged.lat, 25);
    assert.equal(dragged.lng, 110);
    assert.equal(dragged.scale, automatic.scale);
  }
});

test('zoom reaches street-level after 8x and stops at the supported map resolution', () => {
  const point = [{ lat: 0, lng: 0 }];
  const maximum = posterZoomLimit(point, WIDTH, HEIGHT);
  assert.ok(maximum > 8);
  assert.ok(posterCameraForView(point, WIDTH, HEIGHT, { zoom: 32 }).scale > posterCameraForView(point, WIDTH, HEIGHT, { zoom: 8 }).scale);
  assert.equal(
    posterCameraForView(point, WIDTH, HEIGHT, { zoom: POSTER_MAX_ZOOM * 2 }).scale,
    posterCameraForView(point, WIDTH, HEIGHT, { zoom: maximum }).scale,
  );
  assert.equal(
    posterCameraForView(point, WIDTH, HEIGHT, { zoom: 0 }).scale,
    posterCameraForView(point, WIDTH, HEIGHT, { zoom: 0.5 }).scale,
  );
  assert.ok(Object.values(posterCameraForView([], WIDTH, HEIGHT)).every(Number.isFinite));
});

test('current high-zoom map preserves its neighborhood and approximate locations cannot zoom in', () => {
  const point = [{ lat: 31.2, lng: 121.5 }];
  const current = posterCameraForView(point, WIDTH, HEIGHT, {
    initialView: 'current', initialBounds: { south: 31.199, north: 31.201, west: 121.498, east: 121.502 },
  });
  assert.ok(current.scale > 100_000);
  const coarse = posterCameraForView(point, WIDTH, HEIGHT, { precise: false, zoom: 128 });
  assert.deepEqual(coarse, posterCameraForView(point, WIDTH, HEIGHT, { precise: false, zoom: 1 }));
});

test('high-zoom neighborhood travel has distinct pull-out, travel and return-to-detail phases', () => {
  const points = [{ lat: 31.23, lng: 121.47 }, { lat: 31.237, lng: 121.502 }];
  const timeline = buildPosterTimeline(points, WIDTH, HEIGHT, {
    mode: 'follow', initialView: 'current', initialBounds: {
      south: 31.2295, north: 31.2305, west: 121.4695, east: 121.4705,
    }, zoom: 8,
  }, 1);
  const pull = timeline.keyframes.find(frame => frame.phase === 'pull-out' && frame.routePosition === 0);
  const travel = timeline.keyframes.find(frame => frame.phase === 'travel' && frame.routePosition === 1);
  const push = timeline.keyframes.find(frame => frame.phase === 'push-in' && frame.routePosition === 1);
  assert.ok(pull && travel && push);
  assert.ok(pull.progress < travel.progress && travel.progress < push.progress);
  assert.ok(timeline.durationSeconds > 1);
  const start = timeline.sample(0), last = timeline.sample(1);
  assert.ok(pull.camera.scale < start.camera.scale / 5);
  assert.ok(push.camera.scale > travel.camera.scale * 5);
  assert.ok(Math.abs(last.camera.lat - points[1].lat) < 1e-10);
  assert.equal(last.routePosition, 1);
  const middle = timeline.sample((pull.progress + travel.progress) / 2);
  assert.ok(middle.routePosition > 0 && middle.routePosition < 1);
  assert.ok(middle.camera.lng > points[0].lng && middle.camera.lng < points[1].lng);
});

test('fixed animation retains the initial map and advances all the way through its photos', () => {
  const points = [{ lat: 35, lng: 179 }, { lat: 36, lng: -150, startsSegment: true }];
  const timeline = buildPosterTimeline(points, WIDTH, HEIGHT, { mode: 'fixed', initialView: 'overview' }, 45);
  const first = timeline.sample(0), last = timeline.sample(1);
  assert.equal(timeline.durationSeconds, 45);
  assert.equal(last.routePosition, 1);
  assert.ok(Math.abs(first.camera.scale - last.camera.scale) < 1e-8);
  assert.ok(Math.abs(first.camera.lng - last.camera.lng) < 1e-8);
});
