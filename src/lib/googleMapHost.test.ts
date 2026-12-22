import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import type { Access } from '../../android/web/library.ts';
import { DEFAULT_GOOGLE_MAP_ELEMENTS, readGoogleMapElements } from '../../android/web/mapStyle.ts';

function loadGoogleMapHostScript() {
  const html = readFileSync(new URL('../../android/assets/google-map.html', import.meta.url), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'google-map.html should contain an inline script');
  return match[1];
}

test('Google Maps WebView 宿主脚本可初始化地图、切换样式、绘制轨迹并响应鉴权失败', () => {
  const script = loadGoogleMapHostScript();
  const bridgeCalls: Array<{ name: string; args: unknown[] }> = [];
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  let mapOptions: Record<string, unknown> = {};
  let currentCenter = { lat: () => 35.68, lng: () => 139.76 };
  let currentZoom = 11;
  const createdPolylines: Array<{ options: Record<string, unknown>; map: unknown }> = [];
  const appendedScripts: Array<{ src: string }> = [];

  class FakeLatLng {
    private readonly _lat: number;
    private readonly _lng: number;
    constructor(lat: number, lng: number) { this._lat = lat; this._lng = lng; }
    lat() { return this._lat; }
    lng() { return this._lng; }
  }

  class FakeLatLngBounds {
    private readonly sw: FakeLatLng;
    private readonly ne: FakeLatLng;
    constructor(sw: { lat: number; lng: number }, ne: { lat: number; lng: number }) {
      this.sw = new FakeLatLng(sw.lat, sw.lng);
      this.ne = new FakeLatLng(ne.lat, ne.lng);
    }
    getSouthWest() { return this.sw; }
    getNorthEast() { return this.ne; }
  }

  class FakeOverlayView {
    setMap() {}
    getPanes() { return { overlayLayer: { appendChild() {} } }; }
    getProjection() { return { fromLatLngToDivPixel: () => ({ x: 100, y: 120 }) }; }
  }

  const fakeWindow: Record<string, unknown> = {
    ShiguangGoogleMap: new Proxy({}, {
      get: (_target, prop: string) => (...args: unknown[]) => {
        bridgeCalls.push({ name: prop, args });
      },
    }),
    requestAnimationFrame: (cb: () => void) => { cb(); return 1; },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };

  const fakeDocument = {
    body: { classList: { toggle() {} } },
    head: {
      appendChild(el: { src: string }) {
        appendedScripts.push(el);
      },
    },
    getElementById: () => ({}),
    createElement: () => ({ style: {}, className: '', textContent: '', src: '', async: false, defer: false }),
  };

  const context = vm.createContext(Object.assign(fakeWindow, {
    window: fakeWindow,
    document: fakeDocument,
    encodeURIComponent,
    isFinite,
    Math,
    Array,
    JSON,
  }));

  vm.runInContext(script, context);

  const api = fakeWindow.__sgApi as Record<string, (...args: unknown[]) => void>;
  assert.ok(api, '__sgApi should be registered on window');

  api.init({ apiKey: 'AIzaSyTestKey1234567890abcdef', lat: 35.68, lng: 139.76, zoom: 11, dark: true, satellite: false });
  assert.equal(appendedScripts.length, 1);
  assert.ok(appendedScripts[0].src.startsWith('https://maps.googleapis.com/maps/api/js?key=AIzaSyTestKey1234567890abcdef'));

  // Simulate Google Maps JS SDK loaded
  context.google = {
    maps: {
      RenderingType: { RASTER: 'RASTER' },
      LatLng: FakeLatLng,
      LatLngBounds: FakeLatLngBounds,
      OverlayView: FakeOverlayView,
      Geocoder: class {
        geocode(_req: unknown, cb: (res: unknown[], status: string) => void) {
          cb([{
            place_id: 'ChIJXSModoWLGGARILWiCfeu2M0',
            formatted_address: 'Tokyo, Japan',
            address_components: [{ long_name: 'Tokyo' }],
            geometry: { location: new FakeLatLng(35.6762, 139.6503) },
          }], 'OK');
        }
      },
      Polyline: class {
        options: Record<string, unknown>;
        map: unknown;
        constructor(opts: Record<string, unknown>) {
          this.options = opts;
          this.map = opts.map;
          createdPolylines.push(this);
        }
        setMap(m: unknown) { this.map = m; }
      },
      Circle: class {
        setCenter() {}
        setRadius() {}
        setMap() {}
      },
      Map: class {
        constructor(_el: unknown, opts: Record<string, unknown>) { mapOptions = opts; }
        setOptions(opts: Record<string, unknown>) { mapOptions = { ...mapOptions, ...opts }; }
        getCenter() { return currentCenter; }
        getZoom() { return currentZoom; }
        getBounds() { return new FakeLatLngBounds({ lat: 35.0, lng: 139.0 }, { lat: 36.0, lng: 140.0 }); }
        setCenter(c: { lat: number; lng: number }) { currentCenter = { lat: () => c.lat, lng: () => c.lng }; }
        panTo(c: { lat: number; lng: number }) { currentCenter = { lat: () => c.lat, lng: () => c.lng }; }
        setZoom(z: number) { currentZoom = z; }
        fitBounds() {}
        addListener(name: string, fn: (...args: unknown[]) => void) {
          const list = listeners.get(name) ?? [];
          list.push(fn);
          listeners.set(name, list);
        }
      },
      event: { addListenerOnce() {} },
    },
  };

  (fakeWindow.__sgGoogleReady as () => void)();
  assert.equal(mapOptions.renderingType, 'RASTER');
  assert.equal(mapOptions.mapTypeId, 'roadmap');

  // Trigger idle -> onReady + onCameraIdle
  for (const fn of listeners.get('idle') ?? []) fn();
  assert.ok(bridgeCalls.some(call => call.name === 'onReady'));
  assert.ok(bridgeCalls.some(call => call.name === 'onCameraIdle'));

  // Switch to satellite -> always uses pure WGS-84 satellite imagery (avoids China hybrid road offset)
  api.setStyle(false, true, true, true);
  assert.equal(mapOptions.mapTypeId, 'satellite');
  api.setStyle(false, true, false, true);
  assert.equal(mapOptions.mapTypeId, 'satellite');

  // Switch back to roadmap with custom elements toggled
  api.setStyle(false, false, false, true, { cities: true, roads: true, poi: true, transit: true, parks: true, soften: false });
  assert.equal(mapOptions.mapTypeId, 'roadmap');
  assert.equal((mapOptions.styles as unknown[]).length, 0);
  api.setStyle(false, false, false, true, DEFAULT_GOOGLE_MAP_ELEMENTS);
  assert.ok((mapOptions.styles as unknown[]).length > 10);

  // Push in-WebView heatmap points (no-op gracefully without real Canvas 2D context)
  api.setHeat([[39.9087, 116.3975, 12], [31.2304, 121.4737, 4]], false, false);

  // Draw route parts (road + dashed transfer) and progressive road animation line
  api.setRouteParts([
    { kind: 'road', points: [[35.68, 139.76], [35.69, 139.77]] },
    { kind: 'transfer', points: [[35.69, 139.77], [34.69, 135.50]] },
  ], '#bb461b', '#bb461b', 4, true, true);
  assert.equal(createdPolylines.length, 4);
  api.setProgressLine([[35.68, 139.76], [35.685, 139.765]], 'road', '#bb461b', '#bb461b', 4, true, true);
  assert.equal(createdPolylines.length, 6);

  // Place search via Geocoder
  api.searchPlaces(7, 'Tokyo');
  const searchCall = bridgeCalls.find(call => call.name === 'onSearchResult');
  assert.ok(searchCall);
  assert.equal(searchCall.args[0], 7);
  const parsedPlaces = JSON.parse(String(searchCall.args[1]));
  assert.equal(parsedPlaces[0].name, 'Tokyo');
  assert.equal(parsedPlaces[0].coordinateSystem, 'wgs84');

  // Auth failure callback
  (fakeWindow.gm_authFailure as () => void)();
  assert.ok(bridgeCalls.some(call => call.name === 'onAuthFailure'));
});

test('谷歌底图显示元素偏好默认保持清爽并可安全解析', () => {
  assert.deepEqual(readGoogleMapElements(null), DEFAULT_GOOGLE_MAP_ELEMENTS);
  assert.deepEqual(readGoogleMapElements('{bad-json'), DEFAULT_GOOGLE_MAP_ELEMENTS);
  assert.deepEqual(readGoogleMapElements(JSON.stringify({ cities: false, poi: true, soften: false })), {
    cities: false,
    roads: false,
    poi: true,
    transit: false,
    parks: false,
    soften: false,
  });
});

test('Android Access 类型支持 google 底图提供方与配置状态', () => {
  const access: Access = {
    allowed: true,
    partial: false,
    location: true,
    mapConfigured: true,
    mapEnabled: true,
    mapProvider: 'google',
    mapProviders: ['offline', 'amap', 'google'],
    amapConfigured: false,
    googleConfigured: true,
  };
  assert.equal(access.mapProvider, 'google');
  assert.ok(access.mapProviders?.includes('google'));
  assert.equal(access.googleConfigured, true);
});
