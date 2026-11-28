import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * Recursively collects files below a build output directory.
 *
 * @param directory - Directory to traverse.
 * @returns Relative file paths using forward slashes.
 */
function collectFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return collectFiles(absolutePath).map((file) => path.posix.join(entry.name, file));
    }
    return entry.isFile() ? [entry.name] : [];
  });
}

/**
 * Asserts that a required artifact exists and is not empty.
 *
 * @param projectRoot - Absolute project directory.
 * @param relativePath - Artifact path relative to the project directory.
 */
function requireArtifact(projectRoot, relativePath) {
  const absolutePath = path.join(projectRoot, relativePath);
  assert.ok(existsSync(absolutePath), `missing build artifact: ${relativePath}`);
  assert.ok(statSync(absolutePath).size > 0, `empty build artifact: ${relativePath}`);
}

/**
 * Verifies a library package emission and loads its CommonJS entrypoint.
 *
 * @param projectRoot - Absolute package directory.
 */
function verifyPackageArtifacts(projectRoot) {
  requireArtifact(projectRoot, 'dist/index.js');
  requireArtifact(projectRoot, 'dist/index.d.ts');
  const testArtifacts = collectFiles(path.join(projectRoot, 'dist')).filter((file) =>
    /(?:^|\/)[^/]*\.spec\.(?:js|d\.ts)(?:\.map)?$/.test(file),
  );
  assert.deepEqual(testArtifacts, []);
  const require = createRequire(import.meta.url);
  assert.equal(typeof require(path.join(projectRoot, 'dist/index.js')), 'object');
}

/**
 * Verifies the bundled API artifact and its ESM-only dependency handling.
 *
 * @param projectRoot - Absolute API project directory.
 */
function verifyApiArtifacts(projectRoot) {
  requireArtifact(projectRoot, 'dist/main.js');
  requireArtifact(projectRoot, 'dist/main.js.map');
  const bundle = readFileSync(path.join(projectRoot, 'dist/main.js'), 'utf8');
  assert.ok(bundle.includes('HealthController'), 'API bundle omitted the health controller');
  assert.equal(
    /module\.exports = require\(["']jose["']\)/.test(bundle),
    false,
    'ESM-only jose must be bundled rather than emitted as a CommonJS external',
  );
}

const [relativeProjectRoot, kind] = process.argv.slice(2);
assert.ok(relativeProjectRoot, 'project root argument is required');
assert.ok(kind === 'package' || kind === 'api', 'artifact kind must be package or api');
const projectRoot = path.join(repositoryRoot, relativeProjectRoot);
if (kind === 'package') verifyPackageArtifacts(projectRoot);
else verifyApiArtifacts(projectRoot);
