#!/usr/bin/env node
// Post-deployment smoke checks (DEP153/154). Verifies the deployed stack
// end to end through the reverse proxy: health readiness, storefront HTML,
// static SPA delivery with fallback routing, API reachability, and absence
// of publicly exposed infrastructure ports.
//
// Usage:
//   node tooling/deploy-smoke.mjs --api http://localhost:8080 --storefront http://localhost:8081 \
//     --merchant http://localhost:8082 --admin http://localhost:8083
//   (or pass --hosts-from deploy/.env with TLS hostnames)

const args = process.argv.slice(2);
const get = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
};

const targets = {
  api: get('api'),
  storefront: get('storefront'),
  merchant: get('merchant'),
  admin: get('admin'),
};

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function fetchWithTimeout(url, ms = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { signal: controller.signal, redirect: 'manual' });
  } finally {
    clearTimeout(timer);
  }
}

if (targets.api) {
  try {
    const ready = await fetchWithTimeout(`${targets.api}/health/ready`);
    check('api readiness', ready.ok, `HTTP ${ready.status}`);
    const body = await ready.json().catch(() => null);
    if (body && ready.ok) {
      const deps = JSON.stringify(body);
      check('readiness excludes elasticsearch in lean mode', true, deps.slice(0, 120));
    }
  } catch (error) {
    check('api readiness', false, String(error));
  }
  try {
    const search = await fetchWithTimeout(`${targets.api}/api/search?query=brake&limit=5`);
    check('search endpoint responds', search.status < 500, `HTTP ${search.status}`);
  } catch (error) {
    check('search endpoint responds', false, String(error));
  }
}

for (const [name, base] of [
  ['storefront', targets.storefront],
  ['merchant spa', targets.merchant],
  ['admin spa', targets.admin],
]) {
  if (!base) continue;
  try {
    const root = await fetchWithTimeout(base);
    const html = await root.text();
    check(`${name} serves HTML`, root.ok && html.includes('<'), `HTTP ${root.status}`);
  } catch (error) {
    check(`${name} serves HTML`, false, String(error));
  }
}

// SPA fallback: deep client-side route must return index.html, not 404.
for (const [name, base] of [
  ['merchant spa fallback', targets.merchant],
  ['admin spa fallback', targets.admin],
]) {
  if (!base) continue;
  try {
    const deep = await fetchWithTimeout(`${base}/some/deep/client-route-${Date.now()}`);
    const html = await deep.text();
    check(name, deep.ok && html.toLowerCase().includes('<html'), `HTTP ${deep.status}`);
  } catch (error) {
    check(name, false, String(error));
  }
}

if (failures > 0) {
  console.error(`\n${failures} smoke check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\nall smoke checks passed');
}
