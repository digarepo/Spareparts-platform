import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

/**
 * Dockerfile runtime-contract regression guard.
 *
 * The production SSR images resolve relative build asset directories
 * ("build/client", the "public" static mount) against the process working
 * directory at container start. Commit dd38a5b corrected the storefront
 * image by making the application directory the runtime cwd; running from
 * the monorepo root silently falls through to SSR for every asset request
 * (404 HTML bodies, unstyled pages, dead hydration). The deploy-images and
 * release workflows verify the behavior end to end inside built images, but
 * those run only on manual dispatch. This static guard runs in CI on every
 * change so the runtime contract cannot silently regress between image
 * verifications.
 */

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

function dockerfileStages(text) {
  const stages = [];
  let current = null;
  for (const line of text.split('\n')) {
    const stage = line.match(/^FROM\s+\S+(?:\s+AS\s+(\S+))?/i);
    if (stage) {
      current = { name: stage[1] ?? null, workdirs: [], cmds: [], exposes: [], envs: [] };
      stages.push(current);
      continue;
    }
    if (!current) continue;
    const wd = line.match(/^WORKDIR\s+(\S+)/i);
    if (wd) current.workdirs.push(wd[1]);
    const cmd = line.match(/^CMD\s+(.+)/i);
    if (cmd) current.cmds.push(cmd[1]);
    const expose = line.match(/^EXPOSE\s+(\d+)/i);
    if (expose) current.exposes.push(expose[1]);
    const env = line.match(/^ENV\s+(\S+?)=["']?(\S+)["']?\s*$/i);
    if (env) current.envs.push([env[1], env[2]]);
  }
  return stages;
}

test('storefront runtime image runs the SSR server from the app working directory', () => {
  const stages = dockerfileStages(read('apps/storefront/Dockerfile'));
  const runtime = stages.at(-1);
  assert.ok(runtime, 'storefront Dockerfile has a final stage');

  const finalWorkdir = runtime.workdirs.at(-1);
  assert.equal(
    finalWorkdir,
    '/app/apps/storefront',
    `final WORKDIR must be the app directory so relative assetsBuildDirectory ` +
      `and the public static mount resolve; got ${finalWorkdir ?? 'none'}`,
  );

  const cmd = runtime.cmds.at(-1) ?? '';
  assert.match(cmd, /@react-router\/serve\/bin\.js/, 'runtime CMD must invoke react-router serve');
  assert.match(cmd, /build\/server\/index\.js/, 'runtime CMD must point at the server bundle');

  const port = runtime.envs.find(([key]) => key === 'PORT')?.[1];
  assert.equal(port, '3001', 'runtime PORT must match the EXPOSE/healthcheck contract');
  assert.deepEqual(runtime.exposes.at(-1), '3001');
});

test('api runtime image keeps the expected working directory and port contract', () => {
  const stages = dockerfileStages(read('apps/api/Dockerfile'));
  const runtime = stages.at(-1);
  assert.ok(runtime, 'api Dockerfile has a final stage');
  const finalWorkdir = runtime.workdirs.at(-1);
  assert.equal(finalWorkdir, '/app', `api final WORKDIR must be the monorepo root; got ${finalWorkdir}`);
  const cmd = runtime.cmds.at(-1) ?? '';
  assert.match(cmd, /apps\/api\/dist|dist\/main|server\.js|main\.js/, 'api CMD must run the built server');
});

for (const app of ['merchant-dashboard', 'platform-admin']) {
  test(`${app} runtime image serves only static content via nginx`, () => {
    const stages = dockerfileStages(read(`apps/${app}/Dockerfile`));
    const runtime = stages.at(-1);
    assert.ok(runtime, `${app} Dockerfile has a final stage`);
    const text = read(`apps/${app}/Dockerfile`);
    assert.match(
      text,
      /FROM\s+nginx[^\n]*AS\s+runtime/i,
      `${app} runtime must be the static nginx image`,
    );
    assert.match(
      text,
      new RegExp(`COPY --from=build [^\\n]*apps/${app}/build/client`),
      `${app} must copy the built client bundle into the static root`,
    );
  });
}
