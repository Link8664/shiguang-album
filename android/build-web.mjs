import { build } from 'vite';
import { cp, readFile, writeFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';

const outDir = new URL('./build/web/', import.meta.url);
await build({
  configFile: false, root: new URL('./web/', import.meta.url).pathname,
  publicDir: false, plugins: [react()],
  build: {
    outDir: outDir.pathname, emptyOutDir: true, target: 'chrome100',
    rollupOptions: { output: {
      assetFileNames: asset => {
        const mapFont = asset.names.find(name => name === 'festival-serif.otf' || name === 'festival-serif-hant.otf');
        return mapFont ? `assets/${mapFont}` : 'assets/[name]-[hash][extname]';
      },
    } },
  },
});
await cp('public/world-countries.geojson', new URL('world-countries.geojson', outDir));
await cp('public/poster-water.geojson', new URL('poster-water.geojson', outDir));
await cp('public/demo-photos', new URL('demo-photos/', outDir), { recursive: true });
await cp(new URL('./assets/trail-baby.gif', import.meta.url), new URL('trail-baby.gif', outDir));
await cp(new URL('../node_modules/lunar-javascript/LICENSE', import.meta.url), new URL('assets/lunar-javascript.LICENSE.txt', outDir));
await cp(new URL('../node_modules/tz-lookup/LICENSE', import.meta.url), new URL('assets/tz-lookup.LICENSE.txt', outDir));
await cp(new URL('./assets/festival-serif.LICENSE.txt', import.meta.url), new URL('assets/festival-serif.LICENSE.txt', outDir));

// The Android background job uses the same pinned timezone table as the WebView.
const timezoneSource = await readFile(new URL('../node_modules/tz-lookup/tz.js', import.meta.url), 'utf8');
const timezoneData = /var U=("(?:[^"\\]|\\.)*"),T=(\[[^\]]+\]);if\(/.exec(timezoneSource);
if (!timezoneData) throw new Error('Could not read the installed timezone table');
await writeFile(new URL('assets/photo-timezones.json', outDir), JSON.stringify({
  tree: JSON.parse(timezoneData[1]), zones: JSON.parse(timezoneData[2]),
}));
