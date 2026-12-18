import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../../worker/amap-frame.html', import.meta.url), 'utf8');
const script = html.match(/<script nonce="__SCRIPT_NONCE__">([\s\S]*?)<\/script>/)![1]
  .replace('__AMAP_KEY_JSON__', JSON.stringify('test-key'));
const points = [{ id: 'beijing', lat: 39.9, lng: 116.4 }, { id: 'shanghai', lat: 31.2, lng: 121.4 }];
type Handler = (event: object) => void;

function frame(delayed = false, failFirst = false) {
  const events = new Map<string, Handler>();
  const mapEvents = new Map<string, Handler>();
  const gestures = new Map<string, Handler>();
  const conversions: Array<() => void> = [];
  const state = { fits: 0, zoom: 4, heatCount: 0, centers: [] as number[], messages: [] as string[] };
  const parent = { postMessage(message: {type: string}) { state.messages.push(message.type); } };
  const origin = 'https://album.example';
  const win: { addEventListener: (type: string, handler: Handler) => void; albumMapReady?: () => void } = {
    addEventListener: (type, handler) => { events.set(type, handler); },
  };
  class MapStub {
    getZoom() { return state.zoom; }
    getCenter() { return new LngLat(116.4, 39.9); }
    getBounds() { return {
      getSouthWest: () => new LngLat(116, 39),
      getNorthEast: () => new LngLat(117, 40),
    }; }
    getSize() { return {width: 390, height: 360}; }
    lngLatToContainer(ll: LngLat) {return {x: 150 + (ll.getLng() - 115) * 120, y: 170};}
    setZoomAndCenter(zoom: number) { state.fits++; state.zoom = zoom; }
    setCenter(point: LngLat) { state.centers.push(point.getLng()); }
    setBounds() { state.fits++; state.zoom = 7; }
    zoomIn() { state.zoom++; }
    zoomOut() { state.zoom--; }
    on(type: string, handler: Handler) { mapEvents.set(type, handler); }
    plugin(_plugins: string[], callback: () => void) { callback(); }
    add() {}
    remove() {}
  }
  class LngLat {
    private lng: number;
    private lat: number;
    constructor(lng: number, lat: number) { this.lng = lng; this.lat = lat; }
    getLng() { return this.lng; }
    getLat() { return this.lat; }
  }
  runInNewContext(script, {
    window: win, parent, location: { origin }, setTimeout, clearTimeout,
    document: {
      createElement: () => ({}), head: { append() {} },
      getElementById: () => ({ addEventListener: (type: string, handler: Handler) => { gestures.set(type, handler); } }),
    },
    AMap: {
      Map: MapStub, LngLat, Bounds: class {}, Circle: class {},
      HeatMap: class { setOptions() {} setDataSet(data: { data: unknown[] }) { state.heatCount = data.data.length; } },
      convertFrom(locations: LngLat[], _source: string, callback: (status: string, result: { locations?: LngLat[]; infocode?: string }) => void) {
        if (failFirst) { failFirst = false; callback('error', { infocode: '10009' }); return; }
        const complete = () => callback('complete', { locations });
        if (delayed) conversions.push(complete); else complete();
      },
    },
  });
  win.albumMapReady!();
  const drain = () => new Promise<void>((resolve) => setImmediate(resolve));
  const send = async (data: object) => {
    events.get('message')!({ origin, source: parent, data });
    await drain();
  };
  return { state, send, drain, conversions, moveEnd: () => mapEvents.get('moveend')!({}), complete: () => mapEvents.get('complete')!({}), gesture: (name: string, event = {}) => (name === 'dragstart' ? mapEvents : gestures).get(name)!(event) };
}

test('滚动、元数据和空 GPS 批次只更新热点，不重复调整地图范围', async () => {
  const map = frame();
  await map.send({ type: 'photos', photos: points, viewKey: 'album-a' });
  assert.equal(map.state.fits, 1);
  await map.send({ type: 'photos', photos: points.slice(0, 1), viewKey: 'album-a' });
  assert.equal(map.state.heatCount, 1);
  assert.equal(map.state.fits, 1);
  await map.send({ type: 'photos', photos: [], viewKey: 'album-a' });
  assert.equal(map.state.fits, 1);
  await map.send({ type: 'photos', photos: points, viewKey: 'album-b' });
  assert.equal(map.state.fits, 2, '尚未手动调整时，主动切换相册允许重新概览');
});

test('加载 GPS 前手动缩放也保留视野，只有定位全部解除锁定', async () => {
  const map = frame();
  await map.send({ type: 'zoom-in' });
  await map.send({ type: 'photos', photos: points, viewKey: 'album-a' });
  await map.send({ type: 'photos', photos: points.slice(0, 1), viewKey: 'another-month' });
  assert.equal(map.state.fits, 0);
  assert.equal(map.state.zoom, 5);
  await map.send({ type: 'locate' });
  assert.equal(map.state.fits, 1);
  await map.send({ type: 'photos', photos: points, viewKey: 'next-album' });
  assert.equal(map.state.fits, 2);
});

test('拖动、滚轮、双击和双指缩放都保留所选视野', async () => {
  for (const [gesture, event] of [
    ['dragstart', {}], ['wheel', {}], ['dblclick', {}], ['touchstart', { touches: [{}, {}] }],
  ] as const) {
    const map = frame();
    await map.send({ type: 'photos', photos: points, viewKey: 'album-a' });
    map.gesture(gesture, event);
    await map.send({ type: 'photos', photos: points.slice(0, 1), viewKey: 'another-month' });
    assert.equal(map.state.fits, 1, gesture);
  }
});

test('迟到的坐标转换结果不能调整较新范围，等待中手动操作也优先', async () => {
  const map = frame(true);
  await map.send({ type: 'photos', photos: points.slice(0, 1), viewKey: 'album-a' });
  await map.send({ type: 'photos', photos: points.slice(1), viewKey: 'album-b' });
  map.conversions[1](); await map.drain();
  assert.equal(map.state.fits, 1);
  map.conversions[0](); await map.drain();
  assert.equal(map.state.fits, 1);
  const waiting = frame(true);
  await waiting.send({ type: 'photos', photos: points, viewKey: 'album-a' });
  await waiting.send({ type: 'zoom-in' });
  waiting.conversions[0](); await waiting.drain();
  assert.equal(waiting.state.heatCount, 2);
  assert.equal(waiting.state.fits, 0);
});

test('新范围仍在转换时定位全部等待当前结果，不定位旧照片', async () => {
  const map = frame(true);
  await map.send({ type: 'photos', photos: points.slice(0, 1), viewKey: 'album-a' });
  map.conversions[0](); await map.drain();
  assert.equal(map.state.fits, 1);
  await map.send({ type: 'zoom-in' });
  await map.send({ type: 'photos', photos: points.slice(1), viewKey: 'album-b' });
  await map.send({ type: 'locate' });
  assert.equal(map.state.fits, 1, '等待当前范围，不能先拟合旧照片');
  map.conversions[1](); await map.drain();
  assert.equal(map.state.fits, 2, '当前坐标就绪后完成定位');
});

test('手机照片列表移动后地图只平移，保留用户缩放，空位置和同首图不抢视野', async () => {
  const map = frame();
  const view = { type: 'photos', followVisible: true, viewKey: 'phone' };
  await map.send({ ...view, photos: points });
  assert.equal(map.state.zoom, 15);
  await map.send({ type: 'zoom-in' });
  map.moveEnd();
  await new Promise(resolve => setTimeout(resolve, 210));
  assert.ok(map.state.messages.includes('viewport'));
  // Browsing resumes after the range is cleared.
  await map.send({ ...view, photos: points.slice(0, 1) });
  await map.send({ ...view, photos: [] });
  assert.deepEqual(map.state.centers, []);
  await map.send({ ...view, photos: points.slice(1) });
  await map.send({ ...view, photos: points, viewKey: 'another-date' });
  assert.deepEqual(map.state.centers, [121.4, 116.4]);
  assert.equal(map.state.zoom, 16);
});

test('底图与热力图独立确认，单批坐标失败可在原图重试', async () => {
  const map = frame(false, true);
  assert.deepEqual(map.state.messages, ['loading-sdk', 'sdk-ready', 'ready']);
  map.complete();
  const view = { type: 'photos', followVisible: true, photos: points };
  await map.send(view);
  assert.deepEqual(map.state.messages, ['loading-sdk', 'sdk-ready', 'ready', 'base-ready', 'coordinate-error']);
  await map.send(view);
  assert.equal(map.state.heatCount, 2);
  assert.ok(map.state.messages.includes('updated'));
  await map.send({ type: 'probe' });
  assert.deepEqual(map.state.messages.slice(-2), ['base-ready', 'ready']);
});

test('自动平移不筛选，用户拖图停稳后只上报一次范围，筛选期间滚动不抢视野', async () => {
  const map = frame();
  const view = { type: 'photos', followVisible: true, viewKey: 'phone' };
  await map.send({ ...view, photos: points.slice(0, 1) });
  map.moveEnd();
  assert.ok(!map.state.messages.includes('viewport'));
  map.gesture('dragstart');
  map.moveEnd();
  map.moveEnd();
  await new Promise(resolve => setTimeout(resolve, 210));
  assert.equal(map.state.messages.filter(type => type === 'viewport').length, 1);
  await map.send({ ...view, photos: points.slice(1), holdCenter: true });
  assert.deepEqual(map.state.centers, []);
  assert.equal(map.state.heatCount, 2);
  await map.send({ ...view, photos: points.slice(1), holdCenter: false });
  assert.deepEqual(map.state.centers, [121.4]);
});

test('范围筛选包含边界，跨日期变更线时保留两侧照片', async () => {
  const { inViewport } = await import('../../android/web/viewport.ts');
  const area = { west: 170, east: -170, north: 40, south: -20 };
  const photos = [170, 179, -175, -170, 100].map(lng => ({lat: 40, lng}));
  assert.deepEqual(photos.filter(p => inViewport(p, area)).map(p => p.lng), [170, 179, -175, -170]);
  assert.ok(!inViewport({lat: 41, lng: 170}, area));
  assert.ok(!inViewport({}, area));
  assert.ok(inViewport(points[0], {west: 116, east: 117, north: 40, south: 39}));
});
