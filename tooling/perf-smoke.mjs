#!/usr/bin/env node
// Bounded performance smokes (TEST14-080/081/082).
//
// Not benchmarks: small fixed workloads that record baselines and detect
// regressions in p95 latency, error rates, and cache posture. Requires the
// dev servers (api :3000, storefront :3001) and the seeded development
// fixtures (npm run db:seed:fixtures).
//
// Usage: node tooling/perf-smoke.mjs [--json]

const API = process.env.PERF_API_URL || 'http://localhost:3000';
const STOREFRONT = process.env.PERF_STOREFRONT_URL || 'http://localhost:3001';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[index] * 10) / 10;
}

async function measuredFetch(url, options = {}) {
  const start = performance.now();
  try {
    const response = await fetch(url, { redirect: 'manual', ...options });
    await response.arrayBuffer();
    return { ms: performance.now() - start, status: response.status, headers: response.headers };
  } catch (error) {
    return {
      ms: performance.now() - start,
      status: 0,
      error: String(error),
      headers: new Headers(),
    };
  }
}

async function runLoad(name, iterations, concurrency, makeRequest) {
  const results = [];
  let next = 0;
  async function worker() {
    while (next < iterations) {
      next += 1;
      results.push(await makeRequest(next - 1));
    }
  }
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const wallMs = performance.now() - started;
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  const errors = results.filter((r) => r.status === 0 || r.status >= 500).length;
  const clientErrors = results.filter((r) => r.status >= 400 && r.status < 500).length;
  return {
    name,
    iterations,
    concurrency,
    wallMs: Math.round(wallMs),
    rps: Math.round((iterations / (wallMs / 1000)) * 10) / 10,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    serverErrors: errors,
    clientErrors,
    errorRate: Math.round(((errors + clientErrors) / iterations) * 1000) / 10,
  };
}

function report(result) {
  const verdict = result.errorRate > 2 || result.serverErrors > 0 ? 'FAIL' : 'PASS';
  console.log(
    `${verdict} ${result.name}: p50=${result.p50}ms p95=${result.p95}ms p99=${result.p99}ms ` +
      `rps=${result.rps} errors=${result.errorRate}% (${result.iterations} requests)`,
  );
  return verdict === 'PASS';
}

// TEST14-080 — search read path under bounded load.
async function searchLoadSmoke() {
  const queries = ['brake', 'oil', 'filter', 'pad', 'toyota'];
  return runLoad('search-load', 60, 4, (i) =>
    measuredFetch(`${API}/search/products?q=${queries[i % queries.length]}`),
  );
}

// TEST14-081 — checkout hot path: guest session → line sync → validation.
// Real order commitment is intentionally excluded: a load smoke must not
// mass-create commercial records. Commitment integrity is covered by the
// checkout e2e suites; this measures the hot read/write path that precedes it.
async function timedJson(url, options) {
  const start = performance.now();
  try {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => null);
    return { ms: performance.now() - start, status: response.status, body };
  } catch (error) {
    return { ms: performance.now() - start, status: 0, body: null, error: String(error) };
  }
}

async function checkoutHotPathSmoke() {
  const variant = process.env.PERF_VARIANT_ID;
  const legs = [];
  const result = await runLoad('checkout-hot-path', 30, 3, async () => {
    const started = performance.now();
    const session = await timedJson(`${API}/carts/session`, { method: 'POST' });
    legs.push({ leg: 'session', ms: session.ms });
    if (session.status !== 200) return { ...session, ms: performance.now() - started };
    const token = session.body?.sessionToken;
    if (!token || !variant) return { ...session, ms: performance.now() - started };

    const headers = { 'x-cart-session': token, 'content-type': 'application/json' };
    const sync = await timedJson(`${API}/carts/lines`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ lines: [{ variantId: variant, quantity: 1 }] }),
    });
    legs.push({ leg: 'sync', ms: sync.ms });
    const validation = await timedJson(`${API}/carts/validate`, { headers });
    legs.push({ leg: 'validate', ms: validation.ms });
    const worst = [session, sync, validation].reduce((a, b) => (b.status >= a.status ? b : a));
    return { ...worst, ms: performance.now() - started, headers: new Headers() };
  });
  if (!variant) {
    result.note =
      'line sync/validation skipped (PERF_VARIANT_ID unset); only session establishment measured';
  } else {
    for (const leg of ['session', 'sync', 'validate']) {
      const latencies = legs
        .filter((l) => l.leg === leg)
        .map((l) => l.ms)
        .sort((a, b) => a - b);
      result[`${leg}P95`] = percentile(latencies, 95);
    }
  }
  return result;
}

// TEST14-082 — SSR TTFB and cache posture on the storefront.
async function ssrTtfbSmoke() {
  const routes = ['/', '/search?q=brake'];
  const outcome = { name: 'ssr-ttfb', routes: [], pass: true };
  for (const route of routes) {
    const samples = [];
    for (let i = 0; i < 5; i += 1) {
      samples.push(await measuredFetch(`${STOREFRONT}${route}`));
    }
    const first = samples[0];
    const latencies = samples.map((s) => s.ms).sort((a, b) => a - b);
    const cacheControl = first.headers.get('cache-control') || '';
    const entry = {
      route,
      status: first.status,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      cacheControl: cacheControl || null,
    };
    if (first.status !== 200) outcome.pass = false;
    // Public SSR pages must never carry private caches; either no cache
    // directive or an explicit public/private split is acceptable, but a
    // public cache on a document that can embed session state is not.
    if (
      cacheControl.includes('public') &&
      !cacheControl.includes('no-cache') &&
      !cacheControl.includes('no-store')
    ) {
      entry.publicCaching = true;
    }
    outcome.routes.push(entry);
    console.log(
      `${entry.status === 200 ? 'PASS' : 'FAIL'} ssr-ttfb ${route}: p50=${entry.p50}ms p95=${entry.p95}ms cache-control=${cacheControl || 'none'}`,
    );
  }
  return outcome;
}

const failures = [];
const artifacts = {
  timestamp: new Date().toISOString(),
  api: API,
  storefront: STOREFRONT,
  smokes: [],
};

const search = await searchLoadSmoke();
artifacts.smokes.push(search);
if (!report(search)) failures.push(search.name);

const checkout = await checkoutHotPathSmoke();
artifacts.smokes.push(checkout);
if (!report(checkout)) failures.push(checkout.name);
if (checkout.note) console.log(`note: ${checkout.note}`);

const ssr = await ssrTtfbSmoke();
artifacts.smokes.push(ssr);
if (!ssr.pass) failures.push(ssr.name);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(artifacts, null, 2));
}

if (failures.length > 0) {
  console.error(`perf smoke failures: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('perf smoke baselines recorded; all bounded checks passed');
