import assert from 'node:assert/strict';
import test from 'node:test';
import { handleMapRequest } from '../../worker/mapRuntime.js';

const env = { AMAP_KEY: 'public-test-key', AMAP_SECURITY_CODE: 'server-only-test-secret' };
const origin = 'https://album.example';

test('地图配置和文档不向浏览器返回安全密钥', async () => {
  const config = await handleMapRequest(new Request(origin + '/api/map-config'), env, '');
  assert.deepEqual(await config!.json(), { amap: true });
  const frame = await handleMapRequest(new Request(origin + '/amap-frame.html'), env, '<script nonce="__SCRIPT_NONCE__">const key=__AMAP_KEY_JSON__;</script>');
  const html = await frame!.text();
  assert.ok(html.includes('public-test-key'));
  assert.ok(!html.includes(env.AMAP_SECURITY_CODE));
  assert.ok(!html.includes('__SCRIPT_NONCE__'));
  assert.match(frame!.headers.get('content-security-policy')!, /script-src 'self' 'nonce-.*' 'unsafe-eval' https:\/\/\*\.amap\.com/);
  assert.equal(frame!.headers.get('x-frame-options'), 'SAMEORIGIN');
});

test('代理仅请求固定高德上游并覆盖调用方提交的密钥', async () => {
  let called = false;
  const request = new Request(origin + '/_AMapService/v3/assistant/coordinate/convert?key=other&jscode=other&locations=116,39', { headers: { Referer: origin + '/amap-frame.html', Origin: origin } });
  const response = await handleMapRequest(request, env, '', async (input, options) => {
    called = true;
    const target = new URL(String(input));
    assert.equal(target.origin, 'https://restapi.amap.com');
    assert.equal(target.pathname, '/v3/assistant/coordinate/convert');
    assert.equal(target.searchParams.get('key'), env.AMAP_KEY);
    assert.equal(target.searchParams.get('jscode'), env.AMAP_SECURITY_CODE);
    assert.equal(options?.redirect, 'manual');
    return Response.json({ status: '1', info: 'OK' });
  });
  assert.equal(called, true);
  assert.equal(response!.status, 200);
  assert.equal(response!.headers.get('cache-control'), 'no-store');
});

test('拒绝未知路径、跨站请求和重定向，不暴露错误中的密钥', async () => {
  for (const path of ['/https://evil.example/', '/v3/assistant/coordinate/convert/../ip', '/v3/ip', '/%2f%2fevil.example']) {
    const result = await handleMapRequest(new Request(origin + '/_AMapService' + path, { headers: { Referer: origin } }), env, '');
    assert.equal(result!.status, 404);
  }
  const url = origin + '/_AMapService/v3/assistant/coordinate/convert';
  const forbiddenHeaders: Record<string, string>[] = [{}, { Referer: 'https://other.example' }, { Referer: origin, Origin: 'null' }];
  for (const headers of forbiddenHeaders) {
    const result = await handleMapRequest(new Request(url, { headers }), env, '');
    assert.equal(result!.status, 403);
  }
  const failed = await handleMapRequest(new Request(url, { headers: { Referer: origin } }), env, '', async () => { throw new Error(env.AMAP_SECURITY_CODE); });
  assert.equal(failed!.status, 502);
  assert.ok(!(await failed!.text()).includes(env.AMAP_SECURITY_CODE));
  const redirected = await handleMapRequest(new Request(url, { headers: { Referer: origin } }), env, '', async (_input, options) => {
    assert.equal(options?.redirect, 'manual');
    return new Response(null, { status: 302, headers: { Location: 'https://other.example' } });
  });
  assert.equal(redirected!.status, 502);
  assert.equal(redirected!.headers.get('location'), null);
});

test('高德 JSONP 以可执行脚本类型返回，并校验回调名称', async () => {
  const request = (callback: string) => new Request(origin + '/_AMapService/v3/assistant/coordinate/convert?callback=' + encodeURIComponent(callback), { headers: { Referer: origin } });
  const result = await handleMapRequest(request('jsonp_123_'), env, '', async () => new Response('jsonp_123_({"status":"1"})', { headers: { 'Content-Type': 'application/json;charset=UTF-8' } }));
  assert.equal(result!.headers.get('content-type'), 'application/javascript; charset=utf-8');
  assert.equal(result!.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await result!.text(), 'jsonp_123_({"status":"1"})');
  const invalid = await handleMapRequest(request('alert(1)'), env, '');
  assert.equal(invalid!.status, 400);
});
