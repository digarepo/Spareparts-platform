#!/usr/bin/env node
// Storefront static-asset verification (DEP153/154 release verification).
//
// Fetches the rendered storefront HTML from a running production container,
// dynamically discovers every referenced same-origin client asset, and
// verifies each request returns 200 with a non-HTML MIME type and nonempty
// content. An SSR HTML fallback for an asset request is the exact failure
// signature of a misconfigured runtime working directory: the page looks
// "200 OK" while every asset silently serves the index document.
//
// Usage:
//   node tooling/verify-storefront-assets.mjs http://localhost:8081
//   node tooling/verify-storefront-assets.mjs https://staging.lemekina.et

const base = process.argv[2];
if (!base) {
  console.error('usage: node tooling/verify-storefront-assets.mjs <storefront-url>');
  process.exit(2);
}

const STATIC_EXT =
  /\.(css|js|mjs|svg|png|ico|webmanifest|json|woff2?|ttf|map|jpg|jpeg|webp|avif|txt)$/i;

async function fetchWithTimeout(url, ms = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { signal: controller.signal, redirect: 'manual' });
  } finally {
    clearTimeout(timer);
  }
}

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const root = await fetchWithTimeout(base);
check('storefront serves HTML', root.ok, `HTTP ${root.status}`);
const html = await root.text();

// Discover same-origin asset references from src=/href= attributes. Route
// links are skipped: only paths that look like files are requested.
const refs = new Set();
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const ref = match[1];
  if (!ref.startsWith('/') || ref.startsWith('//')) continue;
  if (!STATIC_EXT.test(ref.split('?')[0])) continue;
  refs.add(ref);
}

// Well-known public assets that must exist regardless of markup state.
for (const required of ['/theme-init.js', '/favicon.svg', '/site.webmanifest']) {
  refs.add(required);
}
// Brand assets are referenced by components without a file-extension-only
// discoverable path issue; verify both theme marks explicitly.
for (const required of ['/brand/lemekina-mark-light.svg', '/brand/lemekina-mark-dark.svg']) {
  refs.add(required);
}

check('asset references discovered', refs.size > 0, `${refs.size} references`);

for (const ref of [...refs].sort()) {
  const url = `${base}${ref}`;
  let response;
  try {
    response = await fetchWithTimeout(url);
  } catch (error) {
    check(`asset ${ref}`, false, String(error));
    continue;
  }
  const contentType = response.headers.get('content-type') ?? '';
  const body = await response.arrayBuffer();
  const size = body.byteLength;
  const htmlFallback = contentType.includes('text/html');
  check(
    `asset ${ref}`,
    response.ok && !htmlFallback && size > 0,
    `HTTP ${response.status} ${contentType || 'no-content-type'} ${size}B`,
  );
}

if (failures > 0) {
  console.error(`\n${failures} asset check(s) failed`);
  process.exit(1);
}
console.log('\nall storefront asset checks passed');
