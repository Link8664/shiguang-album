const PROXY_ROUTES = new Map([
  ['/v3/assistant/coordinate/convert', 'https://restapi.amap.com'],
  ['/v3/log/init', 'https://restapi.amap.com'],
  ['/v3/config/district', 'https://restapi.amap.com'],
  ['/v4/map/styles', 'https://webapi.amap.com'],
]);

export async function handleMapRequest(request, env, frameHtml, fetchUpstream = fetch) {
  const url = new URL(request.url);
  const configured = Boolean(env.AMAP_KEY && env.AMAP_SECURITY_CODE);
  if (url.pathname === '/api/map-config') {
    return Response.json({ amap: configured }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (url.pathname === '/amap-frame.html') {
    if (!configured) return new Response('Map is not configured', { status: 503 });
    const nonce = crypto.randomUUID();
    const html = frameHtml.replaceAll('__AMAP_KEY_JSON__', JSON.stringify(env.AMAP_KEY).replaceAll('<', '\\u003c')).replaceAll('__SCRIPT_NONCE__', nonce);
    return new Response(html, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'nonce-" + nonce + "' 'unsafe-eval' https://*.amap.com; style-src 'unsafe-inline' https://*.amap.com; img-src 'self' data: blob: https://*.amap.com https://*.autonavi.com; connect-src 'self' https://*.amap.com https://*.autonavi.com; worker-src 'self' blob:; font-src 'self' data: https://*.amap.com; frame-ancestors 'self'; object-src 'none'; base-uri 'none'",
    } });
  }
  if (!url.pathname.startsWith('/_AMapService/')) return null;
  if (!configured) return new Response('Map is not configured', { status: 503 });
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const path = url.pathname.slice('/_AMapService'.length);
  const host = PROXY_ROUTES.get(path);
  if (!host) return new Response('Map endpoint not allowed', { status: 404 });
  const referer = request.headers.get('referer');
  const origin = request.headers.get('origin');
  try {
    if (!referer || new URL(referer).origin !== url.origin || (origin && origin !== url.origin)) return new Response('Forbidden', { status: 403 });
  } catch { return new Response('Forbidden', { status: 403 }); }
  if (url.search.length > 8192) return new Response('Request too long', { status: 414 });
  const callback = url.searchParams.get('callback');
  if (callback && !/^[A-Za-z_$][\w$]{0,127}$/.test(callback)) return new Response('Invalid callback', { status: 400 });
  const target = new URL(path, host);
  target.search = url.search;
  target.searchParams.set('key', env.AMAP_KEY);
  target.searchParams.set('jscode', env.AMAP_SECURITY_CODE);
  try {
    // Workers supports manual/follow, but rejects redirect:"error" before making the request.
    const response = await fetchUpstream(target, { redirect: 'manual', headers: { Referer: referer } });
    if (response.status >= 300 && response.status < 400) return new Response('Map service unavailable', { status: 502 });
    return new Response(response.body, { status: response.status, headers: {
      // AMap returns JSONP with JSON/octet-stream MIME types; nosniff requires the actual script type.
      'Content-Type': callback ? 'application/javascript; charset=utf-8' : response.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch { return new Response('Map service unavailable', { status: 502 }); }
}
