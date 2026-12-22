import { cp } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildMobileWeb } from '../scripts/build-mobile-web.mjs';

const repository = new URL('../', import.meta.url);
const output = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]) + sep)
  : new URL('./build/mobile-web/', import.meta.url);

await buildMobileWeb(output, 'safari16');
await cp(new URL('android/assets/google-map.html', repository), new URL('google-map.html', output));
