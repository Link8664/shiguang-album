import test from 'node:test';
import assert from 'node:assert/strict';
import type { Photo } from '../data.ts';
import { buildTripEdges, resolveTripEdges, roadTilesForStops, routePosition, routePrefix, transferArc } from '../../android/web/roadRoutes.ts';
import { createCityIndex, type CityRecord } from '../../android/web/geoAlbums.ts';

function photo(id: string, lat: number, lng: number, takenAt: string, assetKey = id): Photo {
  return { id, assetKey, albumId: 'local', source: 'local', src: '', thumbnail: '', title: id,
    location: id, takenAt, lat, lng };
}

function stop(value: Photo, startsSegment = false) {
  return { photo: value, lat: value.lat!, lng: value.lng!, time: Date.parse(value.takenAt), startsSegment };
}

function routePayload(url: string) {
  const encoded = url.slice(url.lastIndexOf('/') + 1);
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
    id: number; from: [number, number]; to: [number, number]; profile: string;
  };
}

test('相邻路段按距离时间与城市分类，key 对同一照片身份稳定', () => {
  const cities: CityRecord[] = [
    ['甲城', '', '甲省 · China', 30, 120, 1_000_000],
    ['乙城', '', '乙省 · China', 31, 121, 1_000_000],
  ];
  const first = photo('a', 30, 120, '2024-01-01T00:00:00Z', 'asset-a');
  const near = photo('b', 30.001, 120.001, '2024-01-01T01:00:00Z', 'asset-b');
  const far = photo('c', 31, 121, '2024-01-01T02:00:00Z', 'asset-c');
  const edges = buildTripEdges([stop(first), stop(near), stop(far)], { cityIndex: createCityIndex(cities) });
  assert.deepEqual(edges.map(edge => edge.kind), ['local', 'transfer']);
  assert.equal(edges[1].fromLabel, '甲城');
  assert.equal(edges[1].toLabel, '乙城');
  assert.equal(edges[1].index, 2);
  const copied = { ...first, id: 'changed-presentation-id' };
  assert.equal(buildTripEdges([stop(first), stop(near)])[0].key, buildTripEdges([stop(copied), stop(near)])[0].key);
});

test('短距离即使相隔很久仍保持 local，明确断段则保持 transfer', () => {
  const first = photo('a', 30, 120, '2024-01-01T00:00:00Z');
  const near = photo('b', 30.01, 120.01, '2024-01-04T00:00:00Z');
  assert.equal(buildTripEdges([stop(first), stop(near)])[0].kind, 'local');
  assert.equal(buildTripEdges([stop(first), stop(near, true)])[0].kind, 'transfer');
});

test('跨日期变更线的弧线与按长度插值不绕地球长边', () => {
  const arc = transferArc([10, 179], [10, -179], 9);
  assert.equal(arc.length, 9);
  assert.ok(arc.at(-1)![1] > 180);
  const middle = routePosition([[10, 179], [10, -179]], 0.5)!;
  assert.ok(Math.abs(middle[1] - 180) < 0.01);
  const prefix = routePrefix([[10, 179], [10, -179]], 0.5);
  assert.equal(prefix.length, 2);
  assert.ok(Math.abs(prefix[1][1] - 180) < 0.01);
});

test('路径前缀按实际段长而非点序号截取', () => {
  const points: [number, number][] = [[0, 0], [0, 1], [0, 4]];
  assert.deepEqual(routePosition(points, 0.5), [0, 2]);
  assert.deepEqual(routePrefix(points, 0.5), [[0, 0], [0, 1], [0, 2]]);
  assert.deepEqual(routePrefix([], 0.5), []);
});

test('瓦片建议去重聚合且坐标边界安全', () => {
  const tiles = roadTilesForStops([
    photo('a', 30.1, 120.1, '2024-01-01T00:00:00Z'),
    photo('b', 34.9, 124.9, '2024-01-01T00:00:00Z'),
    photo('c', 90, 180, '2024-01-01T00:00:00Z'),
  ]);
  assert.equal(tiles[0].name, 'E120_N30.rd5');
  assert.equal(tiles[0].count, 2);
  assert.ok(tiles.some(tile => tile.name === 'E175_N85.rd5'));
});

test('道路解析只使用已安装瓦片，且同批重复坐标只计算一次', async () => {
  const points = [
    photo('a1', 30, 120, '2024-01-01T00:00:00Z'),
    photo('b1', 30.01, 120.01, '2024-01-01T01:00:00Z'),
    photo('a2', 30, 120, '2024-01-01T02:00:00Z'),
    photo('b2', 30.01, 120.01, '2024-01-01T03:00:00Z'),
  ].map(value => stop(value));
  const originalFetch = globalThis.fetch;
  let requests = 0, updates = 0;
  globalThis.fetch = (async () => {
    requests += 1;
    return new Response(JSON.stringify({
      status: 'ready', distanceMeters: 4321,
      points: [[30, 120], [30.005, 120.005], [30.01, 120.01]],
    }), { status: 200 });
  }) as typeof fetch;
  try {
    const resolved = await resolveTripEdges('/native/', points, {
      initialEdges: buildTripEdges(points), availableTiles: new Set(['E120_N30.rd5']), maxSegments: 1,
      onUpdate: (_edges, _edge, progress) => { updates = progress.completed; },
    });
    assert.equal(requests, 1);
    assert.equal(updates, 2);
    assert.deepEqual(resolved.map(edge => edge.kind), ['road', 'local', 'road']);
    assert.equal(resolved[0].distanceMeters, 4321);
    assert.equal(resolved[2].distanceMeters, 4321);
  } finally { globalThis.fetch = originalFetch; }

  requests = 0;
  globalThis.fetch = (async () => { requests += 1; throw new Error('不应请求'); }) as typeof fetch;
  try {
    const unresolved = await resolveTripEdges('/native/', points.slice(0, 2), { availableTiles: [] });
    assert.equal(requests, 0);
    assert.equal(unresolved[0].kind, 'local');
  } finally { globalThis.fetch = originalFetch; }
});

test('原生请求使用正数 long，轮询同一 id 并归一化跨日界坐标', async () => {
  const points = [
    photo('west', 10, 179.9, '2024-01-01T00:00:00Z'),
    photo('east', 10, -179.9, '2024-01-01T01:00:00Z'),
  ].map(value => stop(value));
  const originalFetch = globalThis.fetch;
  let submitted: ReturnType<typeof routePayload> | undefined;
  let statusUrl = '';
  globalThis.fetch = (async input => {
    const url = String(input);
    if (url.includes('road-route-status/')) {
      statusUrl = url;
      return new Response(JSON.stringify({ id: submitted!.id, status: 'ready', points: [[10, 179.9], [10, -179.9]] }), { status: 200 });
    }
    submitted = routePayload(url);
    return new Response(JSON.stringify({ id: submitted.id, status: 'pending' }), { status: 200 });
  }) as typeof fetch;
  try {
    const resolved = await resolveTripEdges('/native/', points, { timeoutMs: 2_000 });
    assert.ok(submitted);
    assert.equal(Number.isSafeInteger(submitted.id), true);
    assert.ok(submitted.id > 0);
    assert.equal(submitted.from[0], 10);
    assert.ok(Math.abs(submitted.from[1] - 179.9) < 1e-9);
    assert.equal(submitted.to[0], 10);
    assert.ok(Math.abs(submitted.to[1] + 179.9) < 1e-9);
    assert.equal(submitted.profile, 'car');
    assert.ok(statusUrl.endsWith(`/road-route-status/${submitted.id}`));
    assert.equal(resolved[0].kind, 'road');
    assert.ok(resolved[0].distanceMeters! > 20_000);
    assert.ok(resolved[0].points.at(-1)![1] > 180);
  } finally { globalThis.fetch = originalFetch; }
});

test('道路匹配在回放和分享之间复用，路线方式和路网版本分别隔离', async () => {
  const stops = [
    stop(photo('cached-start', 30, 120, '2024-01-01T00:00:00Z')),
    stop(photo('cached-end', 30.01, 120.01, '2024-01-01T01:00:00Z')),
  ];
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async (input: string) => {
    if (input.includes('/road-cached/')) return new Response(null, { status: 404 });
    requests++;
    return new Response(JSON.stringify({ status: 'ready', points: [[30, 120], [30.005, 120.006], [30.01, 120.01]] }));
  }) as typeof fetch;
  try {
    const first = await resolveTripEdges('/route-cache-test/', stops, { profile: 'car', roadRevision: 'r1' });
    const shared = await resolveTripEdges('/route-cache-test/', stops, { profile: 'car', roadRevision: 'r1' });
    assert.deepEqual(shared, first);
    assert.equal(shared[0].kind, 'road');
    assert.equal(requests, 1);
    await resolveTripEdges('/route-cache-test/', stops, { profile: 'foot', roadRevision: 'r1' });
    await resolveTripEdges('/route-cache-test/', stops, { profile: 'car', roadRevision: 'r2' });
    assert.equal(requests, 3);
  } finally { globalThis.fetch = originalFetch; }
});

test('已匹配与无结果缓存都在算路队列外读取', { timeout: 2500 }, async () => {
  const stops = Array.from({ length: 3 }, (_, index) => stop(
    photo(String(index), 31.23 + index * .003, 121.47, '2026-12-18T08:00:00Z'),
  ));
  const original = globalThis.fetch;
  let unblock!: () => void, started!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  const blocking = new Promise<void>(resolve => { started = resolve; });
  let cacheHits = 0, unavailable = 0, frontCalls = 0;
  globalThis.fetch = (async (url: string) => {
    if (url.includes('/road-cached/')) {
      return Response.json({ revision: 'ready-fixture', routes: [
        { status: 'ready', points: [[31.23, 121.47], [31.233, 121.47]], cached: true },
        { status: 'unavailable', cached: true },
      ] });
    }
    assert.ok(url.startsWith('/blocked-engine/'));
    frontCalls++;
    const payload = routePayload(url);
    started();
    await gate;
    return Response.json({ id: payload.id, status: 'ready', points: [payload.from, payload.to] });
  }) as typeof fetch;
  const running = resolveTripEdges('/blocked-engine/', stops.slice(0, 2));
  try {
    await blocking;
    const cached = await resolveTripEdges('/warm-cache/', stops, { profile: 'foot', roadRevision: 'ready-fixture',
      onProgress: state => { cacheHits = state.cached; unavailable = state.cachedUnavailable; } });
    assert.deepEqual(cached.map(edge => edge.kind), ['road', 'local']);
    assert.equal(cacheHits, 1);
    assert.equal(unavailable, 1);
    assert.equal(frontCalls, 1);
  } finally {
    unblock();
    await running;
    globalThis.fetch = original;
  }
});

test('长行程批量读取已有步行缓存，只提交缺少的路段', async () => {
  const stops = Array.from({ length: 46 }, (_, index) => stop(
    photo(String(index), 30.2 + index * .001, 120.3, '2024-01-01T00:00:00Z'),
  ));
  const original = globalThis.fetch;
  let reads = 0, submissions = 0;
  globalThis.fetch = (async (input: string) => {
    if (input.includes('road-cached/')) {
      const data = JSON.parse(Buffer.from(input.split('/').at(-1)!, 'base64url').toString('utf8'));
      assert.equal(data.profile, 'foot');
      assert.ok(data.pairs.length <= 40);
      const miss = reads++ === 0;
      return Response.json({ revision: 'warmed', routes: data.pairs.map((points: unknown, index: number) =>
        miss && index === 0 ? null : { status: 'ready', points }) });
    }
    const route = routePayload(input);
    submissions++;
    assert.equal(route.profile, 'foot');
    return Response.json({ id: route.id, status: 'ready', points: [route.from, route.to] });
  }) as typeof fetch;
  try {
    const edges = await resolveTripEdges('/background-warmed/', stops, { profile: 'foot', roadRevision: 'warmed' });
    assert.equal(edges.filter(edge => edge.kind === 'road').length, 45);
    assert.equal(reads, 2);
    assert.equal(submissions, 1);
  } finally { globalThis.fetch = original; }
});

test('旧协议估算完整折线路程，新协议保留最多256个详细路线点', async () => {
  const start = photo('start', 30, 120, '2024-01-01T00:00:00Z');
  const end = photo('end', 30.0255, 120.0255, '2024-01-01T01:00:00Z');
  const stops = [stop(start), stop(end)];
  const detailed = Array.from({ length: 256 }, (_, index): [number, number] =>
    [30 + index * .0001, 120 + index * .0001]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ status: 'ready', points: detailed }), { status: 200 })) as typeof fetch;
  try {
    const [edge] = await resolveTripEdges('/native/', stops);
    assert.equal(edge.kind, 'road');
    assert.equal(edge.points.length, 256);
    assert.deepEqual(edge.points[0], detailed[0]);
    assert.ok(Math.abs(edge.points.at(-1)![0] - detailed.at(-1)![0]) < 1e-10);
    assert.ok(Math.abs(edge.points.at(-1)![1] - detailed.at(-1)![1]) < 1e-10);
    assert.ok(edge.distanceMeters! > 3_000);
  } finally { globalThis.fetch = originalFetch; }
});

test('提交响应返回前取消时使用已生成 id 精确取消，启动前取消不提交', async () => {
  const points = [
    photo('a', 30, 120, '2024-01-01T00:00:00Z'),
    photo('b', 30.01, 120.01, '2024-01-01T01:00:00Z'),
  ].map(value => stop(value));
  const originalFetch = globalThis.fetch;
  let releaseSubmit: (() => void) | undefined;
  let submittedId = 0, cancelledId = 0;
  let markSubmitted!: () => void, markCancelled!: () => void;
  const submitted = new Promise<void>(resolve => { markSubmitted = resolve; });
  const cancelled = new Promise<void>(resolve => { markCancelled = resolve; });
  globalThis.fetch = (async input => {
    const url = String(input);
    if (url.includes('road-route-cancel/')) {
      cancelledId = Number(url.slice(url.lastIndexOf('/') + 1));
      markCancelled();
      return new Response('{}', { status: 200 });
    }
    const payload = routePayload(url);
    submittedId = payload.id;
    markSubmitted();
    await new Promise<void>(resolve => { releaseSubmit = resolve; });
    return new Response(JSON.stringify({ id: payload.id, status: 'pending' }), { status: 200 });
  }) as typeof fetch;
  try {
    const controller = new AbortController();
    const resolving = resolveTripEdges('/native/', points, { signal: controller.signal, timeoutMs: 2_000 });
    await submitted;
    controller.abort(new DOMException('测试取消', 'AbortError'));
    releaseSubmit?.();
    await assert.rejects(resolving, { name: 'AbortError' });
    await cancelled;
    assert.equal(cancelledId, submittedId);

    let requests = 0;
    globalThis.fetch = (async () => { requests += 1; return new Response('{}'); }) as typeof fetch;
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await assert.rejects(resolveTripEdges('/native/', points, { signal: alreadyAborted.signal }), { name: 'AbortError' });
    assert.equal(requests, 0);
  } finally { globalThis.fetch = originalFetch; }
});
