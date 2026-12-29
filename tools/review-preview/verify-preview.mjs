#!/usr/bin/env node
// Content-level verification for the merchant review preview on port 3401.
// HTTP 200 alone is insufficient: every check parses the actual response body
// or headers. Exits nonzero and prints FAIL detail when any check fails.

import { execSync } from 'node:child_process';
import http from 'node:http';

const port = process.env.PREVIEW_PORT || '3401';
const base = `http://localhost:${port}`;
const reviewHost = process.env.REVIEW_HOST || 'review-merchant.lemekina.et';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
}

// Raw node:http transport: the Fetch specification forbids overriding the
// Host header, so fetch() cannot exercise the hostname authorization path.
async function get(path, headers = {}, follow = true) {
  const url = new URL(base + path);
  const first = await new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname, method: 'GET', headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
  if (follow && first.status >= 300 && first.status < 400 && first.headers.location) {
    return get(first.headers.location, headers, true);
  }
  return { status: first.status, headers: { get: (k) => first.headers[k.toLowerCase()] }, text: async () => first.body };
}

const head = execSync('git rev-parse HEAD').toString().trim();

// 1. build-info.json parses as JSON with the expected commit identity.
{
  const res = await get('/build-info.json', { Host: reviewHost });
  const type = res.headers.get('content-type') || '';
  const text = await res.text();
  let info = null;
  try { info = JSON.parse(text); } catch { /* not json */ }
  check('build-info.json parses as JSON', info !== null && typeof info === 'object',
    info ? '' : `first 80 chars: ${text.slice(0, 80)}`);
  check('build-info content-type is JSON', type.includes('json'), type);
  check('build-info commit matches git HEAD', info?.commit === head,
    `served ${info?.commit ?? 'none'} vs HEAD ${head}`);
  check('build-info timestamp is a valid ISO date',
    typeof info?.builtAt === 'string' && !Number.isNaN(Date.parse(info.builtAt)),
    String(info?.builtAt));
  const ageMs = Date.now() - Date.parse(info?.builtAt ?? 0);
  check('build-info timestamp is fresh (under 1 hour)', ageMs >= 0 && ageMs < 3_600_000,
    `${Math.round(ageMs / 60000)} minutes old`);
  check('build-info reports dirty count', typeof info?.dirty === 'number', String(info?.dirty));
}

// 2. The review harness serves real harness HTML with viewport controls,
//    not the SPA fallback.
for (const path of ['/__review', '/__review/']) {
  const res = await get(path, { Host: reviewHost });
  const type = res.headers.get('content-type') || '';
  const body = await res.text();
  check(`${path} content-type is HTML`, type.includes('text/html'), type);
  check(`${path} is the harness, not the SPA shell`,
    body.includes('responsive review') && body.includes('id="presets"'),
    body.includes('responsive review') ? '' : 'SPA fallback detected');
  check(`${path} exposes viewport presets`,
    body.includes('390x844') && body.includes('430x932') && body.includes('320x568'), '');
  check(`${path} has rotate control`, body.includes('id="rotate"'), '');
  check(`${path} embeds the merchant iframe`,
    body.includes('<iframe') && body.includes('src="/"'), '');
  check(`${path} displays build identity`, body.includes('/build-info.json'), '');
}

// 3. The merchant iframe target serves the real application shell.
{
  const res = await get('/', { Host: reviewHost });
  const body = await res.text();
  check('iframe target / serves application shell',
    body.includes('id="root"') || body.includes('modulepreload') || body.includes('/assets/'),
    '');
  const assetMatch = body.match(/\/assets\/[a-z0-9._-]+\.js/i);
  check('application shell references hashed js assets', assetMatch !== null, String(assetMatch));
  if (assetMatch) {
    const asset = await get(assetMatch[0], { Host: reviewHost });
    const assetBody = await asset.text();
    check('referenced entry asset serves JavaScript',
      asset.status === 200 && assetBody.length > 1000,
      `status ${asset.status}, ${assetBody.length} bytes`);
  }
}

// 4. Required static assets.
for (const path of ['/manifest.webmanifest', '/favicon.svg', '/sw.js']) {
  const res = await get(path, { Host: reviewHost });
  const body = await res.text();
  check(`${path} serves real content`, res.status === 200 && body.length > 20,
    `status ${res.status}, ${body.length} bytes`);
}

// 5. Host authorization behavior.
{
  const res = await get('/', { Host: reviewHost }, false);
  check('named review hostname accepted', res.status === 200, `status ${res.status}`);
  const bad = await get('/', { Host: 'unauthorized-review.invalid' }, false);
  check('unauthorized hostname rejected', bad.status === 403, `status ${bad.status}`);
}

// 6. API proxy functionality.
{
  const res = await get('/api/health');
  const text = await res.text();
  let health = null;
  try { health = JSON.parse(text); } catch { /* not json */ }
  check('API proxy /api/health returns 200', res.status === 200, `status ${res.status}`);
  check('API proxy /api/health parses as healthy JSON', health?.ok === true, text.slice(0, 80));
}

let failed = 0;
for (const { name, ok, detail } of results) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`);
  if (!ok) failed += 1;
}
console.log(failed === 0 ? `all ${results.length} preview checks passed` : `${failed} of ${results.length} checks FAILED`);
process.exit(failed === 0 ? 0 : 1);
