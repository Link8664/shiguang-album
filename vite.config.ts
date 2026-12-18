import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { handleMapRequest } from './worker/mapRuntime.js';

export default defineConfig({
  plugins: [react(), {
    name: 'album-map-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !/^\/(api\/map-config|amap-frame\.html|_AMapService\/)/.test(req.url)) { next(); return; }
        try {
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value);
          const request = new Request('http://' + req.headers.host + req.url, { method: req.method, headers });
          const response = await handleMapRequest(request, process.env, await readFile(new URL('./worker/amap-frame.html', import.meta.url), 'utf8'));
          if (!response) { next(); return; }
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch { res.statusCode = 502; res.end('Map service unavailable'); }
      });
    },
  }],
  build: {
    target: 'safari16',
    rollupOptions: {
      input: {
        home: fileURLToPath(new URL('./index.html', import.meta.url)),
        iphone: fileURLToPath(new URL('./iphone/index.html', import.meta.url)),
      },
    },
  },
  server: {
    allowedHosts: ['local.alipay.net'],
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/android/.signing/**', '**/android/build/**'] },
  },
  preview: { allowedHosts: ['local.alipay.net'] },
});
