#!/usr/bin/env node
// Media storage deployment preflight (DEP154). Verifies the filesystem
// media adapter end to end AS THE APPLICATION RUNTIME USER inside the
// running api container: real create, read and delete operations against
// the mounted volume, ownership conformance with the stable uid/gid 999
// contract, and optionally persistence across container recreation.
//
// This is a deployment-time gate, deliberately separate from continuous
// health monitoring: the readiness endpoint performs a write-free access
// check because it is polled constantly, while this preflight proves real
// write capability once per deployment or reconciliation.
//
// Usage (on the deployment host, from the deploy directory parent):
//   node tooling/verify-media-storage.mjs [--compose-dir /opt/marketplace/deploy]
//   node tooling/verify-media-storage.mjs --recreate-test   # also proves persistence across api recreation
//
// Exits non-zero when any check fails. Performs no mutation beyond a
// bounded probe file inside the media root, which is always removed.

const { execFileSync } = await import('node:child_process');

const args = process.argv.slice(2);
const get = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
};
const composeDir = get('compose-dir') ?? 'deploy';
const recreateTest = args.includes('--recreate-test');
const MEDIA_ROOT = '/var/lib/spareparts/media';
const EXPECTED_OWNER = '999'; // stable uid/gid contract — see apps/api/Dockerfile

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function compose(...composeArgs) {
  return execFileSync(
    'docker',
    ['compose', '--env-file', '.env', '-f', 'docker-compose.deploy.yml', ...composeArgs],
    { cwd: composeDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function execInApi(script) {
  // compose exec uses the container's configured user (the non-root runtime
  // user), so every probe below runs with the exact production identity.
  return execFileSync(
    'docker',
    [
      'compose',
      '--env-file',
      '.env',
      '-f',
      'docker-compose.deploy.yml',
      'exec',
      '-T',
      'api',
      'sh',
      '-c',
      script,
    ],
    { cwd: composeDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}

function tryExec(script) {
  try {
    return { ok: true, out: execInApi(script) };
  } catch (error) {
    return { ok: false, out: String(error.stderr ?? error.message ?? error) };
  }
}

console.log('media storage preflight — runtime-user CRUD against the mounted volume');

// 1. Runtime identity: probes must run as the non-root contract user.
const identity = tryExec('id -u');
check(
  'api runtime is the non-root contract user',
  identity.ok && identity.out === EXPECTED_OWNER,
  identity.ok ? `uid=${identity.out}` : identity.out.slice(0, 160),
);

// 2. Mountpoint ownership conforms to the stable uid/gid 999 contract.
const owner = tryExec(`stat -c '%u:%g' ${MEDIA_ROOT}`);
check(
  'media root owned by runtime uid/gid',
  owner.ok && owner.out === `${EXPECTED_OWNER}:${EXPECTED_OWNER}`,
  owner.ok ? owner.out : owner.out.slice(0, 160),
);

// 3. Real create, read and delete cycle as the runtime user.
const crud = tryExec(
  [
    `d=${MEDIA_ROOT}/.preflight-$$`,
    'mkdir -p "$d" || exit 11',
    'printf probe-payload > "$d/probe.bin" || exit 12',
    '[ "$(cat "$d/probe.bin")" = probe-payload ] || exit 13',
    'rm -rf "$d" || exit 14',
    'echo CRUD-OK',
  ].join('; '),
);
check(
  'create/read/delete as runtime user',
  crud.ok && crud.out === 'CRUD-OK',
  crud.ok ? crud.out : `write failure — check volume ownership: ${crud.out.slice(0, 160)}`,
);

// 4. Free space signal (informational failure only when unmeasurable).
const space = tryExec(`df -k ${MEDIA_ROOT} | awk 'NR==2 {print $4}'`);
check(
  'storage free space measurable',
  space.ok && /^\\d+$/.test(space.out),
  space.out ? `${Math.floor(Number(space.out) / 1048576)} GiB free` : 'unmeasurable',
);

// 5. Optional persistence proof across api container recreation.
if (recreateTest) {
  const seed = tryExec(
    `mkdir -p ${MEDIA_ROOT}/.preflight-persist && printf persistence > ${MEDIA_ROOT}/.preflight-persist/probe.bin && echo SEEDED`,
  );
  check('persistence probe written', seed.ok && seed.out === 'SEEDED', seed.out.slice(0, 120));
  try {
    compose('up', '-d', '--force-recreate', 'api');
  } catch (error) {
    check('api container recreation', false, String(error).slice(0, 160));
  }
  const deadline = Date.now() + 90_000;
  let ready = false;
  while (Date.now() < deadline) {
    const probe = tryExec(
      'node -e "fetch(\'http://127.0.0.1:3000/health/ready\').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && echo READY',
    );
    if (probe.ok && probe.out.includes('READY')) {
      ready = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  check('api ready after recreation', ready, ready ? 'ready' : 'not ready within 90s');
  const persisted = tryExec(
    `cat ${MEDIA_ROOT}/.preflight-persist/probe.bin 2>/dev/null || echo MISSING`,
  );
  check(
    'probe object persists across container recreation',
    persisted.ok && persisted.out === 'persistence',
    persisted.out.slice(0, 120),
  );
  execInApi(`rm -rf ${MEDIA_ROOT}/.preflight-persist`);
}

if (failures > 0) {
  console.error(`media storage preflight: ${failures} check(s) failed`);
  process.exit(1);
}
console.log('media storage preflight: all checks passed');
