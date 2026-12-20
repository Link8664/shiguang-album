import assert from 'node:assert/strict';
import test from 'node:test';
import { PosterMapCapture, posterMapFrameKey, type PosterMapFrameRequest } from '../../android/web/posterMapCapture.ts';
import { readMapStyle } from '../../android/web/mapStyle.ts';

const baseRequest = (): PosterMapFrameRequest => ({
  camera: { lat: 31, lng: 541, scale: 200, longitudeScale: 0.8 },
  width: 720, height: 600, pixelWidth: 1440, pixelHeight: 1200, cityNames: true,
  points: [{ lat: 30, lng: -541 }],
});

const decodePayload = (url: string) => {
  const encoded = url.split('/').at(-1)!;
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - encoded.length % 4) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
};

test('capture builds bounded physical request and normalizes date-line longitudes', async t => {
  const originalFetch = globalThis.fetch;
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const calls: string[] = [];
  let closed = false;
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true,
    value: async () => ({ width: 1440, height: 1200, close: () => { closed = true; } }) });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    if (url.includes('/poster-map/')) {
      const request = decodePayload(url);
      return Response.json({ id: request.id, image: `/phone/test/poster-map-image/${request.generation}/${request.id}`,
        width: 1440, height: 1200, points: [[12.5, -4]], approval: '审图号', logo: [80, 24],
        center: [31.1, -179], scale: request.pixelsPerDegree });
    }
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap);
    else delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  });

  const capture = new PosterMapCapture('/phone/test/');
  const frame = await capture.capture(baseRequest(), new AbortController().signal);
  const payload = decodePayload(calls[0]);
  assert.equal(payload.lng, -179);
  assert.deepEqual(payload.points, [[30, 179]]);
  assert.equal(payload.pixelsPerDegree, 320);
  assert.equal(payload.width, 1440);
  assert.equal(payload.height, 1200);
  assert.equal(payload.mapStyle, 'standard');
  assert.equal(frame.mapStyle, 'standard');
  assert.deepEqual(frame.points, [{ x: 12.5, y: -4 }]);
  assert.deepEqual(frame.center, { lat: 31.1, lng: -179 });
  assert.equal(frame.scale, payload.pixelsPerDegree);
  frame.close(); frame.close();
  assert.equal(closed, true);
  capture.close();
});

test('卫星截图请求、预览缓存和原生返回样式保持一致', async t => {
  assert.equal(readMapStyle(null), 'standard');
  assert.equal(readMapStyle('invalid'), 'standard');
  assert.equal(readMapStyle('satellite'), 'satellite');
  const standard = baseRequest();
  const satellite = { ...standard, mapStyle: 'satellite' as const };
  assert.equal(posterMapFrameKey(standard), posterMapFrameKey({ ...standard, mapStyle: 'standard' }));
  assert.notEqual(posterMapFrameKey(standard), posterMapFrameKey(satellite));
  const originalFetch = globalThis.fetch;
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  let returnedStyle = 'satellite';
  let imageRequests = 0;
  const payloads: Record<string, unknown>[] = [];
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true,
    value: async () => ({ width: 1440, height: 1200, close: () => {} }) });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/poster-map/')) {
      const request = decodePayload(url); payloads.push(request);
      return Response.json({ id: request.id, image: `/phone/test/poster-map-image/${request.generation}/${request.id}`,
        width: 1440, height: 1200, points: [[0, 0]], approval: '© Apple Maps', logo: [80, 24],
        center: [31, -179], scale: request.pixelsPerDegree, mapStyle: returnedStyle });
    }
    if (url.includes('/poster-map-image/')) imageRequests++;
    return new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap);
    else Reflect.deleteProperty(globalThis, 'createImageBitmap');
  });
  const capture = new PosterMapCapture('/phone/test/');
  const frame = await capture.capture(satellite);
  assert.equal(payloads[0].mapStyle, 'satellite');
  assert.equal(frame.mapStyle, 'satellite');
  frame.close();
  returnedStyle = 'standard';
  await assert.rejects(capture.capture(satellite), /地图样式不匹配/);
  assert.equal(imageRequests, 1, '错误底图的图片不得进入缓存或渲染');
  capture.close();
});

test('capture rejects non-phone paths and mismatched native image paths', async t => {
  assert.throws(() => new PosterMapCapture('https://example.com/phone/test/'), /\/phone/);
  assert.throws(() => new PosterMapCapture('/api/test/'), /\/phone/);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ image: 'https://example.com/map.png', width: 10, height: 10,
    points: [], approval: '', logo: [0, 0], center: [0, 0], scale: 1 })) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const capture = new PosterMapCapture('/phone/test/');
  await assert.rejects(capture.capture({ ...baseRequest(), points: [] }, new AbortController().signal), /图片路径/);
  capture.close();
});

test('capture polls a pending native screenshot until metadata is ready', async t => {
  const originalFetch = globalThis.fetch;
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const calls: string[] = [];
  let request: Record<string, unknown> | undefined;
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true,
    value: async () => ({ width: 20, height: 10, close: () => {} }) });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    if (url.includes('/poster-map/')) {
      request = decodePayload(url);
      return Response.json({ pending: true });
    }
    if (url.includes('/poster-map-status/')) {
      return Response.json({ id: request!.id, image: `/phone/test/poster-map-image/${request!.generation}/${request!.id}`,
        width: 20, height: 10, points: [], approval: '', logo: [0, 0], center: [31, -179], scale: 10 });
    }
    return new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap);
    else delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  });
  const capture = new PosterMapCapture('/phone/test/');
  const frame = await capture.capture({ ...baseRequest(), pixelWidth: 20, pixelHeight: 10, points: [] });
  assert.ok(calls.some(url => /poster-map-status\/\d+\/\d+$/.test(url)));
  frame.close();
  capture.close();
});

test('abort during pending poll stops status requests and cancels the exact request', async t => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input); calls.push(url);
    if (url.includes('/poster-map/')) return Response.json({ pending: true });
    return new Response();
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const capture = new PosterMapCapture('/phone/test/');
  const controller = new AbortController();
  const pending = capture.capture(baseRequest(), controller.signal);
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort();
  await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(calls.filter(url => url.includes('/poster-map-status/')).length, 0);
  assert.ok(calls.some(url => /poster-map-cancel\/\d+\/\d+$/.test(url)));
  capture.close();
});

test('abort cancels the exact native request and rejects the capture', async t => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input); calls.push(url);
    if (url.includes('poster-map-cancel/')) return Promise.resolve(new Response());
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const capture = new PosterMapCapture('/phone/test/');
  const controller = new AbortController();
  const pending = capture.capture(baseRequest(), controller.signal);
  controller.abort();
  await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(calls.some(url => /poster-map-cancel\/\d+\/\d+$/.test(url)));
  capture.close();
});
