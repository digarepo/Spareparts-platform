/**
 * Storefront bundle budget enforcement.
 *
 * The storefront's performance posture depends on route-level code
 * splitting and lazy hydration staying intact. Without a mechanical budget
 * nothing stops a dependency or an eager import from silently inflating
 * the initial payload, so CI runs this after every production build.
 * Budgets are gzip sizes with deliberate headroom over the measured
 * baseline (worst chunk 57k, total JS 266k, total CSS 16k at introduction)
 * so legitimate growth passes while regressions fail. Tighten them as the
 * baseline improves rather than loosening them to absorb bloat.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const BUDGETS = Object.freeze({
  /** Largest single JavaScript chunk, gzip kB. */
  singleChunkKb: 100,
  /** All JavaScript assets combined, gzip kB. */
  totalJsKb: 400,
  /** All stylesheet assets combined, gzip kB. */
  totalCssKb: 40,
});

const assetsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'build',
  'client',
  'assets',
);

if (!existsSync(assetsDir)) {
  console.error(`Bundle assets not found at ${assetsDir}. Run the production build first.`);
  process.exit(1);
}

const gzipSize = (bytes) => gzipSync(bytes).length;

const files = readdirSync(assetsDir)
  .filter((name) => name.endsWith('.js') || name.endsWith('.css'))
  .map((name) => ({
    name,
    gzipKb: gzipSize(readFileSync(join(assetsDir, name))) / 1024,
    isJs: name.endsWith('.js'),
  }));

if (files.length === 0) {
  console.error(`No JavaScript or stylesheet assets found in ${assetsDir}.`);
  process.exit(1);
}

const totalJsKb = files.filter((f) => f.isJs).reduce((sum, f) => sum + f.gzipKb, 0);
const totalCssKb = files.filter((f) => !f.isJs).reduce((sum, f) => sum + f.gzipKb, 0);
const worst = files.reduce((max, f) => (f.gzipKb > max.gzipKb ? f : max), files[0]);

console.log('Bundle budget report (gzip):');
for (const file of files.sort((a, b) => b.gzipKb - a.gzipKb).slice(0, 5)) {
  console.log(`  ${file.gzipKb.toFixed(1).padStart(6)} kB  ${file.name}`);
}
console.log(`  total js ${totalJsKb.toFixed(1)} kB / budget ${BUDGETS.totalJsKb} kB`);
console.log(`  total css ${totalCssKb.toFixed(1)} kB / budget ${BUDGETS.totalCssKb} kB`);

const breaches = [];
if (worst.gzipKb > BUDGETS.singleChunkKb) {
  breaches.push(
    `largest chunk ${worst.name} is ${worst.gzipKb.toFixed(1)} kB gzip, budget ${BUDGETS.singleChunkKb} kB`,
  );
}
if (totalJsKb > BUDGETS.totalJsKb) {
  breaches.push(`total javascript ${totalJsKb.toFixed(1)} kB gzip, budget ${BUDGETS.totalJsKb} kB`);
}
if (totalCssKb > BUDGETS.totalCssKb) {
  breaches.push(`total css ${totalCssKb.toFixed(1)} kB gzip, budget ${BUDGETS.totalCssKb} kB`);
}

if (breaches.length > 0) {
  console.error('\nBundle budget exceeded:');
  for (const breach of breaches) console.error(`  - ${breach}`);
  process.exit(1);
}
console.log('Bundle budgets satisfied.');
