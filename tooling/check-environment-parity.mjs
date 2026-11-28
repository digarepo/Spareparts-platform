#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const semanticRoots = ['domains', 'packages/contracts', 'packages/observability'];
const forbidden = [
  {
    pattern: /process\.env/,
    message: 'direct process.env access is forbidden in semantic packages',
  },
  {
    pattern: /import\.meta\.env/,
    message: 'direct import.meta.env access is forbidden in semantic packages',
  },
  {
    pattern: /NODE_ENV\s*(===|!==|==|!=)/,
    message: 'environment-specific semantic branching is forbidden',
  },
];

const failures = [];
for (const semanticRoot of semanticRoots) {
  for (const file of walk(join(root, semanticRoot))) {
    if (!file.endsWith('.ts') || file.endsWith('.d.ts')) continue;
    if (file.includes(`${join('src', 'test')}`)) continue;
    const text = readFileSync(file, 'utf8');
    for (const rule of forbidden) {
      if (rule.pattern.test(text)) {
        failures.push(`${relative(root, file)}: ${rule.message}`);
      }
    }
  }
}

if (failures.length > 0) {
  console.error('Environment parity check failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log('Environment parity check passed');

function* walk(directory) {
  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (['node_modules', 'dist', 'coverage'].includes(entry)) continue;
    const path = join(directory, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) yield* walk(path);
    else if (stat.isFile()) yield path;
  }
}
