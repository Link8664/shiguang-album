import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const dist = path.join(root, 'dist');
const assets = {};
const releases = new Map([
  ['/downloads/Shiguang-1.0.0.apk', '7d81c8cd8612580decb5e6ff79203175f216b22dbefa15b7b5841450e3034422'],
  ['/downloads/Shiguang-1.0.1.apk', '7e68ac5efcf534aea561ee153c79f1ecfced5c86a2e6f0c5e87167dc234d0fd9'],
  ['/downloads/Shiguang-1.0.2.apk', 'c20a13cda62e6869cbbd218e65e89f43611f59c37468e4d5368767b8ea60354d'],
  ['/downloads/Shiguang-1.0.20.apk', 'bdd105fe4a4fed35a30e0762e8531d9f9faf8c8228716505b6d0e10c5d957861'],
]);
const mime = {
  '.apk': 'application/vnd.android.package-archive',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
};
async function collect(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + '/' + entry.name;
    if (entry.name === 'server' || entry.name === '.openai' || entry.name === '_headers') continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(absolute, relative);
    else {
      const data = await readFile(absolute);
      if (relative.startsWith('/downloads/') && !releases.has(relative)) throw new Error('Unexpected release file: ' + relative);
      if (releases.has(relative) && createHash('sha256').update(data).digest('hex') !== releases.get(relative)) {
        throw new Error('The Android download does not match the signed release.');
      }
      assets[relative] = { body: data.toString('base64'), size: data.length, type: mime[path.extname(relative)] ?? 'application/octet-stream' };
    }
  }
}
await collect(dist);
for (const apkPath of releases.keys()) {
  if (!assets[apkPath]) throw new Error('Missing Android release: ' + apkPath);
  assets[apkPath].download = path.basename(apkPath);
}
const frame = await readFile(path.join(root, 'worker/amap-frame.html'), 'utf8');
const runtime = (await readFile(path.join(root, 'worker/mapRuntime.js'), 'utf8')).replace(/^export /gm, '');
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://images.unsplash.com; connect-src 'self'; worker-src 'self'; frame-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
const bundle = runtime + '\nconst ASSETS=' + JSON.stringify(assets) + ';\nconst FRAME=' + JSON.stringify(frame) + ';\nconst HEADERS=' + JSON.stringify(securityHeaders) + `;
export default { async fetch(request, env) {
  const mapResponse = await handleMapRequest(request, env, FRAME);
  if (mapResponse) return mapResponse;
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', {status:405});
  const path = new URL(request.url).pathname;
  if (path === '/iphone') return Response.redirect(new URL('/iphone/', request.url), 302);
  if (['/downloads/Shiguang-1.0.3.apk', '/downloads/Shiguang-1.0.4.apk', '/downloads/Shiguang-1.0.5.apk',
      '/downloads/Shiguang-1.0.6.apk', '/downloads/Shiguang-1.0.7.apk', '/downloads/Shiguang-1.0.8.apk',
      '/downloads/Shiguang-1.0.9.apk', '/downloads/Shiguang-1.0.10.apk',
      '/downloads/Shiguang-1.0.11.apk', '/downloads/Shiguang-1.0.12.apk', '/downloads/Shiguang-1.0.13.apk',
      '/downloads/Shiguang-1.0.14.apk', '/downloads/Shiguang-1.0.15.apk', '/downloads/Shiguang-1.0.16.apk', '/downloads/Shiguang-1.0.17.apk', '/downloads/Shiguang-1.0.18.apk', '/downloads/Shiguang-1.0.19.apk'].includes(path)) {
    return Response.redirect(new URL('/downloads/Shiguang-1.0.20.apk', request.url), 302);
  }
  const target = path.endsWith('/') ? path + 'index.html' : path;
  const asset = Object.hasOwn(ASSETS, target) ? ASSETS[target] : null;
  if (!asset) return new Response('Not found', {status:404});
  let offset = 0;
  const body = request.method === 'HEAD' ? null : new ReadableStream({
    pull(controller) {
      const end = Math.min(offset + 262144, asset.body.length);
      if (offset < end) {
        const binary = atob(asset.body.slice(offset, end));
        controller.enqueue(Uint8Array.from(binary, char => char.charCodeAt(0)));
        offset = end;
      }
      if (offset === asset.body.length) controller.close();
    },
  });
  return new Response(body, { headers: {
    ...HEADERS, 'Content-Type':asset.type, 'Content-Length': String(asset.size),
    ...(asset.download ? { 'Content-Disposition': 'attachment; filename="' + asset.download + '"' } : {}),
    'Cache-Control':path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : path.endsWith('.geojson') ? 'public, max-age=604800' : 'no-cache'
  }});
}};
`;
await mkdir(path.join(dist, 'server'), { recursive: true });
await mkdir(path.join(dist, '.openai'), { recursive: true });
await writeFile(path.join(dist, 'server/index.js'), bundle);
await writeFile(path.join(dist, '.openai/hosting.json'), await readFile(path.join(root, '.openai/hosting.json')));
console.log('Worker built with ' + Object.keys(assets).length + ' bundled assets; credentials come from runtime secrets.');
