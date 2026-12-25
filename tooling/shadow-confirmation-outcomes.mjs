#!/usr/bin/env node
// Shadow confirmation measurable-outcomes report.
//
// Compares recorded shadow decisions (what the policy engine would have
// done) against the merchant actions that actually happened, producing the
// agreement matrix the rollout review needs before enforcement can ever be
// considered. Read-only: the report never writes to any database.
//
// Usage:
//   node tooling/shadow-confirmation-outcomes.mjs
//   SHADOW_OUTCOMES_DATABASE_URL=postgres://... node tooling/shadow-confirmation-outcomes.mjs
//   node tooling/shadow-confirmation-outcomes.mjs --json report.json
//
// Connection resolution order: SHADOW_OUTCOMES_DATABASE_URL, then
// DATABASE_URL from the environment or root .env. The restricted web role
// cannot read decision rows by design (platform-internal evidence), so use
// a migration/recorder-grade read connection, never production write paths.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function unquote(value) {
  return value ? value.trim().replace(/^"|"$/g, '') : value;
}

function resolveDatabaseUrl() {
  if (process.env.SHADOW_OUTCOMES_DATABASE_URL)
    return unquote(process.env.SHADOW_OUTCOMES_DATABASE_URL);
  if (process.env.DATABASE_URL) return unquote(process.env.DATABASE_URL);
  try {
    const env = readFileSync(join(root, '.env'), 'utf8');
    const line = env.split('\n').find((l) => l.startsWith('DATABASE_URL='));
    if (line) return unquote(line.slice('DATABASE_URL='.length));
  } catch {
    // fall through
  }
  return null;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main() {
  const jsonOut = process.argv.includes('--json')
    ? process.argv[process.argv.indexOf('--json') + 1]
    : null;
  const url = resolveDatabaseUrl();
  if (!url) {
    console.error('no database connection available; set SHADOW_OUTCOMES_DATABASE_URL');
    process.exit(2);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // One row per decided order, joined to its eventual merchant-side
    // outcome. Outcome classification uses the order's current status and
    // the status history timestamps: confirmed means a human or lifecycle
    // transition moved it forward; declined/expired mean it never committed.
    const { rows } = await client.query(`
      SELECT d.order_id,
             d.tenant_id,
             d.decision,
             d.reason_codes,
             d.evaluated_at,
             o.status AS order_status,
             o.created_at AS order_created_at,
             (SELECT MIN(h.changed_at) FROM order_status_history h
               WHERE h.order_id = o.id AND h.new_status = 'confirmed') AS confirmed_at,
             (SELECT MIN(h.changed_at) FROM order_status_history h
               WHERE h.order_id = o.id AND h.new_status IN ('cancelled', 'expired')) AS terminated_at
        FROM order_confirmation_decisions d
        JOIN orders o ON o.id = d.order_id
       ORDER BY d.evaluated_at`);

    const matrix = {
      eligible_confirmed: 0,
      eligible_declined_or_expired: 0,
      eligible_still_pending: 0,
      ineligible_confirmed: 0,
      ineligible_declined_or_expired: 0,
      ineligible_still_pending: 0,
    };
    const reasonHistogram = {};
    const confirmLatenciesMs = [];
    const decisionLatenciesMs = [];

    for (const row of rows) {
      const key = row.decision === 'eligible' ? 'eligible' : 'ineligible';
      let outcome;
      if (row.confirmed_at) {
        outcome = 'confirmed';
        confirmLatenciesMs.push(
          new Date(row.confirmed_at).getTime() - new Date(row.order_created_at).getTime(),
        );
      } else if (row.terminated_at) {
        outcome = 'declined_or_expired';
      } else {
        outcome = 'still_pending';
      }
      matrix[`${key}_${outcome}`] += 1;
      for (const reason of row.reason_codes ?? []) {
        reasonHistogram[reason] = (reasonHistogram[reason] ?? 0) + 1;
      }
      decisionLatenciesMs.push(
        new Date(row.evaluated_at).getTime() - new Date(row.order_created_at).getTime(),
      );
    }

    confirmLatenciesMs.sort((a, b) => a - b);
    decisionLatenciesMs.sort((a, b) => a - b);

    const report = {
      generatedAt: new Date().toISOString(),
      decisionsTotal: rows.length,
      agreementMatrix: matrix,
      reasonHistogram,
      merchantConfirmationLatencyMs: {
        samples: confirmLatenciesMs.length,
        median: percentile(confirmLatenciesMs, 50),
        p95: percentile(confirmLatenciesMs, 95),
      },
      evaluationLatencyAfterCreationMs: {
        samples: decisionLatenciesMs.length,
        median: percentile(decisionLatenciesMs, 50),
        p95: percentile(decisionLatenciesMs, 95),
      },
      interpretation:
        'eligible_confirmed is the automation-consistent population; ' +
        'eligible_declined_or_expired marks divergence requiring policy review; ' +
        'ineligible_confirmed shows merchants committing despite recorded gaps ' +
        '(expected during the terms-capture gap era). Enforcement is justified ' +
        'only when eligible divergence is explainable and ineligible_confirmed ' +
        'is dominated by reason codes the enforcement milestone removes.',
    };

    const text = [
      `shadow confirmation outcomes — ${report.generatedAt}`,
      `decisions analyzed: ${report.decisionsTotal}`,
      '',
      'agreement matrix:',
      ...Object.entries(matrix).map(([k, v]) => `  ${k}: ${v}`),
      '',
      'reason histogram:',
      ...(Object.keys(reasonHistogram).length
        ? Object.entries(reasonHistogram)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `  ${k}: ${v}`)
        : ['  (none)']),
      '',
      `merchant confirmation latency ms: median=${report.merchantConfirmationLatencyMs.median} p95=${report.merchantConfirmationLatencyMs.p95} (n=${report.merchantConfirmationLatencyMs.samples})`,
      `evaluation latency after creation ms: median=${report.evaluationLatencyAfterCreationMs.median} p95=${report.evaluationLatencyAfterCreationMs.p95} (n=${report.evaluationLatencyAfterCreationMs.samples})`,
    ].join('\n');

    console.log(text);
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`shadow outcomes report failed: ${error.message}`);
  process.exit(1);
});
