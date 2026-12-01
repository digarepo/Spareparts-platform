import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = require.resolve('web-streams-polyfill/dist/polyfill.es5.js');
const target = resolve(appRoot, 'public/web-streams-polyfill.js');

mkdirSync(dirname(target), { recursive: true });
const contents = readFileSync(source, 'utf8');
const guarded = `if(typeof ReadableStream==='undefined'||typeof WritableStream==='undefined'||typeof TransformStream==='undefined'){\n${contents}\nwindow.__webStreamsPolyfillActive=true;\n}\n`;
writeFileSync(target, guarded);
