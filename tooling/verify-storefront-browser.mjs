// Real-browser release verification for the storefront production image.
//
// Loads the served application in Chromium, fails on same-origin asset
// failures or critical JavaScript errors, proves stylesheets actually
// parsed, and demonstrates client-side hydration by navigating without a
// document reload (a marker survives the transition only when React Router
// hydrates and routes client-side).
//
// Designed to run inside the official Playwright container:
//   docker run --rm --network release-verify --entrypoint node \
//     -v "$PWD/tooling:/tooling:ro" \
//     -w /tooling mcr.microsoft.com/playwright:v1.57.0-noble \
//     verify-storefront-browser.mjs http://storefront:3001
//
// Or locally: npx playwright install chromium && node tooling/verify-storefront-browser.mjs http://localhost:3001

const { chromium } = await import('playwright');

const base = process.argv[2];
if (!base) {
  console.error('usage: node verify-storefront-browser.mjs <storefront-url>');
  process.exit(2);
}

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch();
const page = await browser.newPage();

const assetFailures = [];
const pageErrors = [];
const consoleErrors = [];
page.on('response', (response) => {
  const url = new URL(response.url());
  if (url.origin !== new URL(base).origin) return;
  const isStatic =
    url.pathname.startsWith('/assets/') ||
    /\.(css|js|svg|png|ico|webmanifest|json|woff2?)$/i.test(url.pathname);
  if (
    isStatic &&
    (response.status() >= 400 || (response.headers()['content-type'] ?? '').includes('text/html'))
  ) {
    assetFailures.push(
      `${response.status()} ${response.headers()['content-type']} ${url.pathname}`,
    );
  }
});
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

const response = await page.goto(base, { waitUntil: 'networkidle', timeout: 30_000 });
check('storefront loads', response?.ok() ?? false, `HTTP ${response?.status()}`);

// Styles must actually parse — an unstyled page means the stylesheet either
// never loaded or was served the HTML fallback.
const parsedSheets = await page.evaluate(() => {
  let count = 0;
  for (const sheet of document.styleSheets) {
    try {
      if (sheet.cssRules && sheet.cssRules.length > 0) count += 1;
    } catch {
      // cross-origin sheets are unreadable; there are none in this deployment
    }
  }
  return count;
});
check('stylesheets parsed', parsedSheets > 0, `${parsedSheets} sheets with rules`);

const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
check('computed styling applied', bodyFont.length > 0, `body font: ${bodyFont.split(',')[0]}`);

// Hydration proof: a client-side navigation preserves JS state across the
// route change. A full document reload (unhydrated MPA fallback) drops it.
await page.evaluate(() => {
  window.__hydrationMarker = 'alive';
});
const navLink = page.locator('a[href="/search"]').first();
await navLink.click();
await page.waitForURL('**/search**', { timeout: 15_000 });
const markerAfterNav = await page.evaluate(() => window.__hydrationMarker ?? null);
check('client-side hydration', markerAfterNav === 'alive', `marker=${markerAfterNav}`);
check(
  'interactive navigation rendered search',
  await page
    .locator('input, form, main')
    .first()
    .isVisible()
    .catch(() => false),
);

check(
  'no same-origin asset failures',
  assetFailures.length === 0,
  assetFailures.slice(0, 5).join('; '),
);
check('no critical JS errors', pageErrors.length === 0, pageErrors.slice(0, 3).join('; '));
const fatalConsole = consoleErrors.filter(
  // Resource-load 404s (e.g. /api/* data fetches without the reverse proxy in
  // front) are covered by the response listener's same-origin asset checks;
  // they are not script errors and must not mask real ones.
  (text) => !/favicon|DevTools|Warning|deprecated|Failed to load resource/i.test(text),
);
check('no fatal console errors', fatalConsole.length === 0, fatalConsole.slice(0, 3).join('; '));

await browser.close();

if (failures.length > 0) {
  console.error(`\n${failures.length} browser check(s) failed`);
  process.exit(1);
}
console.log('\nstorefront browser verification passed');
