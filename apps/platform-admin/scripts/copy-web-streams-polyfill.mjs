import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = require.resolve('web-streams-polyfill/dist/polyfill.es5.js');
const target = resolve(appRoot, 'public/web-streams-polyfill.js');

mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
