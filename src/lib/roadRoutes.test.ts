import test from 'node:test';
import assert from 'node:assert/strict';
import type { Photo } from '../data.ts';
import { buildTripEdges, canMatchRoad, getTransportEmoji, resolveTripEdges, restoreTransportEmojis, roadTilesForStops, routePosition, routePrefix, setTransportEmoji, transferArc } from '../../android/web/roadRoutes.ts';
import { createCityIndex, type CityRecord } from '../../android/web/geoAlbums.ts';
import { trailChunk } from '../../android/web/trailTransport.ts';
import { planPosterRoutePoints } from '../../android/web/sharePoster.ts';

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
    ['甲城', '', '甲省 · China', 26, 112, 1_000_000],
    ['乙城', '', '乙省 · China', 27, 113, 1_000_000],
  ];
  const first = photo('a', 26, 112, '2024-01-01T00:00:00Z', 'asset-a');
  const near = photo('b', 26.001, 112.001, '2024-01-01T01:00:00Z', 'asset-b');
  const far = photo('c', 27, 113, '2024-01-01T02:00:00Z', 'asset-c');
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

test('跨城交通标记在照片身份不变时恢复，旧路由计划不会复活已清除标记', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const entries = new Map<string, string>();
  let storageFailed = false;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storageFailed) throw new Error('write failed');
      entries.set(key, value);
    },
  } });
  try {
    const cities = createCityIndex([
      ['甲城', '', '甲省 · China', 30, 120, 1_000_000],
      ['乙城', '', '乙省 · China', 30.2, 120, 1_000_000],
    ]);
    const a = photo('a', 30, 120, '2024-01-01T00:00:00Z', 'asset-a');
    const b = photo('b', 30.2, 120, '2024-01-01T01:00:00Z', 'asset-b');
    const stops = [stop(a), stop(b)];
    assert.equal(buildTripEdges(stops)[0].kind, 'local');
    const classified = buildTripEdges(stops, { cityIndex: cities });
    assert.equal(classified[0].kind, 'transfer');
    const key = classified[0].key;
    assert.equal(setTransportEmoji(key, '🚄'), true);

    assert.equal(buildTripEdges(stops)[0].kind, 'local');
    assert.equal(buildTripEdges(stops)[0].emoji, undefined, '旧标记不能单独决定是否跨城');
    const previousPlan = buildTripEdges([stop({ ...a, id: 'presentation-a' }), stop(b)], { cityIndex: cities });
    assert.equal(previousPlan[0].key, key);
    assert.equal(previousPlan[0].kind, 'transfer');
    assert.equal(previousPlan[0].emoji, '🚄');
    assert.equal(setTransportEmoji(key, '✈️'), true);
    const currentPlan = restoreTransportEmojis(previousPlan);
    const route = { id: 23, tripId: 13, points: [[30, 120], [30.2, 120]] as [number, number][], breaks: [1] };
    assert.equal(trailChunk({ ...route, edges: currentPlan }, 0).edges?.[0]?.emoji, '✈️');
    assert.equal(setTransportEmoji(key, ''), true);
    const cleared = restoreTransportEmojis(previousPlan);
    assert.equal(getTransportEmoji(key), '');
    assert.equal(cleared[0].kind, 'transfer');
    assert.equal(trailChunk({ ...route, id: 24, edges: cleared }, 0).edges?.[0]?.emoji, undefined);
    assert.equal(buildTripEdges(stops, { cityIndex: cities })[0].emoji, undefined);
    const shanghai = [stop(photo('city', 31.2184, 121.43456, '2024-01-01T00:00:00Z')),
      stop(photo('island', 31.785, 121.21, '2024-01-04T00:00:00Z'), true)];
    const oldShanghaiKey = buildTripEdges(shanghai)[0].key;
    assert.equal(setTransportEmoji(oldShanghaiKey, '🚄'), true);
    const corrected = buildTripEdges(shanghai)[0];
    assert.equal(corrected.kind, 'local');
    assert.equal(corrected.emoji, undefined, '以前误标的同城交通方式不能复活虚线');
    assert.equal(restoreTransportEmojis([corrected])[0].emoji, undefined);
    storageFailed = true;
    assert.equal(setTransportEmoji(key, '🚢'), false);
    assert.equal(getTransportEmoji(key), '');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('上海直辖市区县同城跨天保持实线，邻近江苏浙江城市仍可分类为跨城', () => {
  const cities = createCityIndex([
    ['上海', 'Shanghai|上海市', 'China', 31.2184, 121.43456, 14_987_000],
    ['苏州', 'Suzhou', 'Jiangsu · China', 31.30242, 120.61807, 1_650_000],
    ['嘉兴', 'Jiaxing', 'Zhejiang · China', 30.77235, 120.74804, 988_000],
    ['南通', 'Nantong', 'Jiangsu · China', 31.97791, 120.8793, 823_000],
  ]);
  const center = stop(photo('上海城区', 31.2184, 121.43456, '2024-01-01T00:00:00Z'));
  const examples = [[31.785, 121.21], [30.741, 121.342], [31.089, 120.979], [31.1443, 121.8083]] as const;
  for (const [index, [lat, lng]] of examples.entries()) {
    const district = stop(photo(`上海区县${index}`, lat, lng, '2024-01-05T00:00:00Z'), true);
    const edge = buildTripEdges([center, district], { cityIndex: cities })[0];
    assert.equal(edge.kind, 'local');
    assert.equal(edge.fromLabel, '上海市');
    assert.equal(edge.toLabel, '上海市');
    assert.equal(buildTripEdges([center, district])[0].kind, 'local', '直辖市判定可在城市索引加载前完成');
  }
  for (const [lat, lng] of [[31.30242, 120.61807], [30.77235, 120.74804], [31.384, 120.981], [31.45, 121.12]]) {
    const neighbor = stop(photo('邻市', lat, lng, '2024-01-05T00:00:00Z'));
    const edge = buildTripEdges([center, neighbor], { cityIndex: cities })[0];
    assert.equal(edge.kind, 'transfer');
    assert.notEqual(edge.toLabel, '上海市');
  }
});

test('同一城市的长距离连接保持 local，超过原生 BRouter 上限时仅保留实线', async () => {
  const cities = createCityIndex([['同城市', '', 'Guangdong · China', 23.6, 113.3, 1_000_000]]);
  const first = stop(photo('同城南区', 23.05, 113.3, '2024-01-01T00:00:00Z'));
  const near = stop(photo('同城中区', 23.7, 113.3, '2024-01-05T00:00:00Z'), true);
  const far = stop(photo('同城北区', 24.15, 113.3, '2024-01-10T00:00:00Z'), true);
  const [short] = buildTripEdges([first, near], { cityIndex: cities });
  const [long] = buildTripEdges([first, far], { cityIndex: cities });
  assert.equal(short.kind, 'local');
  assert.equal(canMatchRoad(short), true);
  assert.equal(long.kind, 'local');
  assert.equal(canMatchRoad(long), false);
  const fetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => { requests++; throw new Error('超出原生上限的路段不得请求 BRouter'); }) as typeof fetch;
  try {
    assert.deepEqual(await resolveTripEdges('/native/', [first, far], { initialEdges: [long] }), [long]);
    assert.equal(requests, 0);
  } finally { globalThis.fetch = fetch; }
});

test('不同省份的同名城市不合并，已确认同城的海报采样也不恢复旧断段', () => {
  const cities = createCityIndex([
    ['同名市', '', '甲省 · China', 26, 112, 1_000_000],
    ['同名市', '', '乙省 · China', 26.2, 112, 1_000_000],
  ]);
  const first = stop(photo('甲地', 26, 112, '2024-01-01T00:00:00Z'));
  const second = stop(photo('乙地', 26.2, 112, '2024-01-01T01:00:00Z'));
  assert.equal(buildTripEdges([first, second], { cityIndex: cities })[0].kind, 'transfer');

  const stops = Array.from({ length: 8 }, (_, index) => stop(photo(`上海-${index}`,
    index % 2 ? 31.785 : 30.741, index % 2 ? 121.21 : 121.342,
    `2024-01-0${index + 1}T00:00:00Z`), index > 0));
  const edges = buildTripEdges(stops);
  assert.ok(edges.every(edge => edge.kind === 'local'));
  assert.ok(planPosterRoutePoints(stops, edges, true, 4).every(point => !point.startsSegment));
  assert.ok(planPosterRoutePoints(stops, edges, false, 4).every(point => !point.startsSegment));
  const detailedEdges = edges.map((edge, index) => index ? edge : { ...edge, kind: 'road' as const,
    points: [edge.points[0], [31.22, 121.3] as [number, number], edge.points[1]] });
  assert.ok(planPosterRoutePoints(stops, detailedEdges, true, 4).every(point => !point.startsSegment));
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
