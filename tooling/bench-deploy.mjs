#!/usr/bin/env node
// Deployment benchmark runner (DEP155). Measures production-build latency,
// throughput and error rates against a deployed stack, plus container
// resource snapshots. Run over LAN, never through the tunnel/uplink.
//
// Usage:
//   BENCH_API_URL=http://staging:3000 node tooling/bench-deploy.mjs \
//     --scenario search --concurrency 10 --duration 30
//
// Scenarios: search, browse, mixed. Results append to bench-results.jsonl.

import { writeFileSync, appendFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const get = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const API = process.env.BENCH_API_URL ?? 'http://localhost:3000';
const SCENARIO = get('scenario', 'mixed');
const CONCURRENCY = Number(get('concurrency', '10'));
const DURATION_S = Number(get('duration', '30'));
const TAG = get('tag', 'untagged');

const QUERIES = ['brake pad', 'oil filter', 'clutch', 'BPN500', 'headlight', 'suspension'];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[index] * 10) / 10;
}

async function one(url) {
  const start = performance.now();
  try {
    const response = await fetch(url);
    await response.arrayBuffer();
    return { ms: performance.now() - start, ok: response.status < 400, status: response.status };
  } catch {
    return { ms: performance.now() - start, ok: false, status: 0 };
  }
}

function urlFor(kind, iteration) {
  const q = encodeURIComponent(QUERIES[iteration % QUERIES.length]);
  if (kind === 'search') return `${API}/api/search?query=${q}&page=1&limit=20`;
  if (kind === 'browse') return `${API}/api/catalog/products?page=${(iteration % 5) + 1}&limit=20`;
  // mixed: 70% search, 30% browse — representative of marketplace traffic shape
  return iteration % 10 < 7
    ? `${API}/api/search?query=${q}&page=1&limit=20`
    : `${API}/api/catalog/products?page=${(iteration % 5) + 1}&limit=20`;
}

const samples = [];
let errors = 0;
let iteration = 0;
const deadline = performance.now() + DURATION_S * 1000;

async function worker() {
  while (performance.now() < deadline) {
    const mine = iteration;
    iteration += 1;
    const result = await one(urlFor(SCENARIO, mine));
    samples.push(result.ms);
    if (!result.ok) errors += 1;
  }
}

console.log(`bench: scenario=${SCENARIO} concurrency=${CONCURRENCY} duration=${DURATION_S}s target=${API}`);
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
samples.sort((a, b) => a - b);
const total = samples.length;
const summary = {
  tag: TAG,
  scenario: SCENARIO,
  concurrency: CONCURRENCY,
  duration_s: DURATION_S,
  target: API,
  at: new Date().toISOString(),
  requests: total,
  rps: Math.round((total / DURATION_S) * 10) / 10,
  errors,
  error_rate: total ? Math.round((errors / total) * 10000) / 100 : 0,
  p50: percentile(samples, 50),
  p95: percentile(samples, 95),
  p99: percentile(samples, 99),
};
console.log(JSON.stringify(summary, null, 2));
appendFileSync('bench-results.jsonl', `${JSON.stringify(summary)}\n`);
console.log('appended to bench-results.jsonl — record docker stats snapshot separately:');
console.log('  docker stats --no-stream --format json >> bench-resources.jsonl');
