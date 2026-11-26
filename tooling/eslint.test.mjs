import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { ESLint } from 'eslint';

const eslint = new ESLint();
const filePath = 'packages/core/src/id/generate-id.ts';

/**
 * Lints a TypeScript fixture through the repository's real ESLint configuration.
 *
 * @param source - Fixture source evaluated at a project-owned TypeScript path.
 * @returns Diagnostics produced by the active configuration.
 * @throws {Error} When configuration loading or linting fails.
 */
async function messages(source) {
  const [result] = await eslint.lintText(source, { filePath });
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  return result.messages;
}

test('loads ESLint and preserves type-aware promise errors', async () => {
  const diagnostics = await messages('Promise.resolve(1);');
  assert.ok(
    diagnostics.some(
      ({ ruleId, severity }) =>
        ruleId === '@typescript-eslint/no-floating-promises' && severity === 2,
    ),
  );
});

test('resolves compatible AJV majors for ESLint and modern consumers', () => {
  const require = createRequire(import.meta.url);
  const eslintRequire = createRequire(require.resolve('eslint'));
  assert.match(eslintRequire('ajv/package.json').version, /^6\./);
  assert.match(require('ajv/package.json').version, /^8\./);
});

test('keeps frontend Node typings aligned with the root declaration', () => {
  const require = createRequire(import.meta.url);
  const expected = require('@types/node/package.json').version;
  for (const workspace of ['storefront', 'platform-admin', 'merchant-dashboard']) {
    const workspaceRequire = createRequire(
      new URL(`../apps/${workspace}/package.json`, import.meta.url),
    );
    assert.equal(workspaceRequire('@types/node/package.json').version, expected, workspace);
  }
});

test('keeps the complete installed dependency graph valid', () => {
  const report = JSON.parse(
    execFileSync(
      'npx',
      ['--yes', '--prefer-offline', '--package=npm@11.21.3', 'npm', 'ls', '--all', '--json'],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      },
    ),
  );
  assert.deepEqual(report.problems ?? [], []);
});

test('keeps Prisma generation ahead of dependent verification targets', () => {
  const nx = JSON.parse(readFileSync(new URL('../nx.json', import.meta.url), 'utf8'));
  assert.equal(nx.targetDefaults.generate.cache, false);
  assert.ok(nx.targetDefaults.typecheck.dependsOn.includes('generate'));
  assert.ok(nx.targetDefaults.test.dependsOn.includes('generate'));
});

test('keeps API and Nest RxJS type identity aligned', () => {
  const apiRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
  const nestRequire = createRequire(apiRequire.resolve('@nestjs/common'));
  assert.equal(apiRequire.resolve('rxjs'), nestRequire.resolve('rxjs'));
});

test('preserves the core prefer-const error', async () => {
  const diagnostics = await messages('let value = 1; export { value };');
  assert.ok(
    diagnostics.some(({ ruleId, severity }) => ruleId === 'prefer-const' && severity === 2),
  );
});

test('requires documentation for exported functions at warning level', async () => {
  const diagnostics = await messages(
    'export function increment(value: number) { return value + 1; }',
  );
  assert.ok(
    diagnostics.some(({ ruleId, severity }) => ruleId === 'jsdoc/require-jsdoc' && severity === 1),
  );
});

test('requires parameter and return documentation', async () => {
  const diagnostics = await messages(
    '/** Increments a value. */\nexport function increment(value: number) { return value + 1; }',
  );
  for (const expected of ['jsdoc/require-param', 'jsdoc/require-returns']) {
    assert.ok(
      diagnostics.some(({ ruleId }) => ruleId === expected),
      expected,
    );
  }
});

test('requires examples for shared helpers', async () => {
  const diagnostics = await messages('/** Describes a helper. */\nexport function helper() {}');
  assert.ok(diagnostics.some(({ ruleId }) => ruleId === 'jsdoc/require-example'));
});

test('requires throws documentation for explicit failures', async () => {
  const diagnostics = await messages(
    '/** Rejects an operation. */\nexport function reject() { throw new Error("Rejected"); }',
  );
  assert.ok(diagnostics.some(({ ruleId }) => ruleId === 'jsdoc/require-throws'));
});

test('uses TypeScript types instead of JSDoc type annotations', async () => {
  const diagnostics = await messages(
    '/**\n * Increments a value.\n * @param {number} value - Input value.\n * @returns {number} Incremented value.\n */\nexport function increment(value: number) { return value + 1; }',
  );
  assert.ok(diagnostics.some(({ ruleId }) => ruleId === 'jsdoc/no-types'));
});

test('accepts a documented shared helper', async () => {
  const diagnostics = await messages(
    '/**\n * Increments a value.\n *\n * @param value - Input value.\n * @returns Incremented value.\n * @example\n * increment(1);\n */\nexport function increment(value: number) { return value + 1; }',
  );
  assert.deepEqual(diagnostics, []);
});

test('keeps JavaScript tooling outside TypeScript project-service requirements', async () => {
  const [result] = await eslint.lintText('process.stdout.write("ok");', {
    filePath: 'tooling/check.mjs',
  });
  assert.deepEqual(result.messages, []);
});

test('excludes generated React Router types', async () => {
  assert.equal(await eslint.isPathIgnored('apps/storefront/.react-router/types/routes.ts'), true);
});
