import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildMobileWeb } from '../scripts/build-mobile-web.mjs';

const output = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]) + sep)
  : new URL('./build/mobile-web/', import.meta.url);

await buildMobileWeb(output, 'safari16');
