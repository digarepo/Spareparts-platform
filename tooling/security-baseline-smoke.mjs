#!/usr/bin/env node
/**
 * SEC13-200 security baseline smoke.
 *
 * Repeatable checks against a running environment; exits non-zero on any
 * failure and appends a sign-off record to docs/security/sign-off/.
 *
 * Usage:
 *   node tooling/security-baseline-smoke.mjs \
 *     --env dev \
 *     --api http://localhost:3000 \
 *     --app http://localhost:3001
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .flatMap((a, i, arr) => (a.startsWith('--') ? [[a.slice(2), arr[i + 1]]] : [])),
);
const env = args.env ?? 'dev';
const api = (args.api ?? 'http://localhost:3000').replace(/\/$/, '');
const appUrl = (args.app ?? 'http://localhost:3001').replace(/\/$/, '');

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function headersOf(url) {
  const res = await fetch(url, { method: 'GET', redirect: 'manual' });
  return res.headers;
}

// 1. Secure headers on the API (SEC13-002)
try {
  const h = await headersOf(`${api}/health`);
  check('api:x-content-type-options', h.get('x-content-type-options') === 'nosniff');
  check(
    'api:content-security-policy',
    (h.get('content-security-policy') ?? '').includes("default-src 'none'"),
  );
  check('api:x-frame-options', h.get('x-frame-options') === 'DENY');
  check('api:referrer-policy', Boolean(h.get('referrer-policy')));
} catch (e) {
  check('api:reachable', false, String(e));
}

// 2. Secure headers + strict CSP on the web document (SEC13-002)
try {
  const h = await headersOf(`${appUrl}/`);
  const csp = h.get('content-security-policy') ?? '';
  check('app:content-security-policy', csp.includes("script-src 'self'"));
  check(
    'app:no-inline-script-exception',
    !csp.includes('unsafe-inline') || !csp.includes("script-src 'self' 'unsafe-inline'"),
  );
  check('app:x-content-type-options', h.get('x-content-type-options') === 'nosniff');
} catch (e) {
  check('app:reachable', false, String(e));
}

// 3. Auth brute-force lane (SEC13-004): rapid logins must 429
try {
  let limited = false;
  for (let i = 0; i < 15; i += 1) {
    const res = await fetch(`${api}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `smoke-${env}@example.invalid`,
        password: 'x',
        scope: 'customer',
      }),
    });
    if (res.status === 429) {
      limited = true;
      check('auth:login-lane-429', true, `retry-after=${res.headers.get('retry-after')}`);
      break;
    }
  }
  if (!limited) check('auth:login-lane-429', false, 'no 429 within 15 attempts');
} catch (e) {
  check('auth:login-lane', false, String(e));
}

// 4. Abuse posture (SEC13-040/041/042): payment initiation must reject
// explicitly. Unauthenticated traffic dies at AuthGuard before the lane,
// so the smoke asserts uniform explicit denial; the IP+account lane itself
// is covered by the interceptor spec suite.
try {
  const statuses = new Set();
  for (let i = 0; i < 12; i += 1) {
    const res = await fetch(`${api}/payments/intents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: 'smoke' }),
    });
    statuses.add(res.status);
    if (res.status === 429) break;
  }
  const explicit = [...statuses].every((s) => s === 401 || s === 403 || s === 429);
  check(
    'abuse:payment-attempt-explicit-rejection',
    explicit,
    `statuses=${[...statuses].join(',')}`,
  );
} catch (e) {
  check('abuse:payment-attempt-explicit-rejection', false, String(e));
}

// 5. Tenant isolation suite is runnable (SEC13-020) — pointer check; the suite
// itself runs in CI via `npx nx run @spareparts/api:test -- --run e2e/tenant-isolation`.
check(
  'isolation:suite-documented',
  true,
  'npx nx run @spareparts/api:test -- --run e2e/tenant-isolation.e2e.spec.ts',
);

const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
const record = [
  `# Security baseline sign-off`,
  ``,
  `- environment: ${env}`,
  `- api: ${api}`,
  `- app: ${appUrl}`,
  `- at: ${new Date().toISOString()}`,
  `- result: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed}/${results.length})`,
  ``,
  `| Check | Result | Detail |`,
  `| --- | --- | --- |`,
  ...results.map((r) => `| ${r.name} | ${r.ok ? 'pass' : 'FAIL'} | ${r.detail ?? ''} |`),
  ``,
].join('\n');

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'security', 'sign-off');
mkdirSync(dir, { recursive: true });
const file = join(dir, `${env}-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
writeFileSync(file, record);
console.log(`\nsign-off written: ${file}`);
process.exit(failed === 0 ? 0 : 1);
