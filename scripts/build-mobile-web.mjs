import { build } from 'vite';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';

const repository = new URL('../', import.meta.url);

export async function buildMobileWeb(outDir, target, { sourcemap = false } = {}) {
  await build({
    configFile: false,
    root: fileURLToPath(new URL('android/web/', repository)),
    publicDir: false,
    plugins: [react()],
    build: {
      outDir: fileURLToPath(outDir),
      emptyOutDir: true,
      target,
      sourcemap,
      rollupOptions: { output: {
        assetFileNames: asset => {
          const mapFont = asset.names.find(name => name === 'festival-serif.otf' || name === 'festival-serif-hant.otf');
          return mapFont ? `assets/${mapFont}` : 'assets/[name]-[hash][extname]';
        },
      } },
    },
  });

  const files = [
    ['public/world-countries.geojson', 'world-countries.geojson'],
    ['public/poster-water.geojson', 'poster-water.geojson'],
    ['android/assets/trail-baby.gif', 'trail-baby.gif'],
    ['node_modules/lunar-javascript/LICENSE', 'assets/lunar-javascript.LICENSE.txt'],
    ['node_modules/tz-lookup/LICENSE', 'assets/tz-lookup.LICENSE.txt'],
    ['android/assets/festival-serif.LICENSE.txt', 'assets/festival-serif.LICENSE.txt'],
    ['android/assets/memory-poetry.LICENSE.txt', 'assets/memory-poetry.LICENSE.txt'],
  ];
  for (const [source, destination] of files) {
    await cp(new URL(source, repository), new URL(destination, outDir));
  }
  await cp(new URL('public/demo-photos/', repository), new URL('demo-photos/', outDir), { recursive: true });

  // Native background jobs use the timezone data from the same pinned dependency as the UI.
  const timezoneSource = await readFile(new URL('node_modules/tz-lookup/tz.js', repository), 'utf8');
  const timezoneData = /var U=("(?:[^"\\]|\\.)*"),T=(\[[^\]]+\]);if\(/.exec(timezoneSource);
  if (!timezoneData) throw new Error('Could not read the installed timezone table');
  await writeFile(new URL('assets/photo-timezones.json', outDir), JSON.stringify({
    tree: JSON.parse(timezoneData[1]), zones: JSON.parse(timezoneData[2]),
  }));
}
