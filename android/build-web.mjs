import { buildMobileWeb } from '../scripts/build-mobile-web.mjs';

const debug = process.argv[2] === 'debug';
const output = new URL(debug ? './build/web-debug/' : './build/web/', import.meta.url);
await buildMobileWeb(output, 'chrome100', { sourcemap: debug ? 'inline' : false });
