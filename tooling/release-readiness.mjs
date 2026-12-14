#!/usr/bin/env node
// TEST14-200 — release readiness verification report generator.
//
// Implements Domain AF (320-domain-af-release-readiness-governance.md):
// the decision is explicit, binary, and recorded. Automatic no-go
// conditions are evaluated as machine checks where evidence exists;
// conditions that cannot be machine-verified are listed as human
// attestations, and silence is not approval — an unattested human gate
// renders the verdict no-go.
//
// Usage:
//   node tooling/release-readiness.mjs --evidence evidence.json
//   node tooling/release-readiness.mjs --run-suites        (executes release-blocking suites live)
//
// Evidence JSON shape:
//   { "suites": { "<suite-id>": { "passed": true, "detail": "679/679" } },
//     "attestations": { "<gate-id>": { "attested": true, "by": "...", "note": "..." } } }

import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'tooling/release-suites.json'), 'utf8'));
const args = process.argv.slice(2);

function git(command) {
  try {
    return execSync(`git ${command}`, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

// Domain AF §6 automatic no-go conditions, mapped to evidence.
const HARD_BLOCKS = [
  {
    id: 'invariant-violations',
    condition: 'Known invariant violations',
    machineCheck: 'all release-blocking integration suites pass',
    suiteIds: ['api'],
  },
  {
    id: 'cross-tenant-leakage',
    condition: 'Known cross-tenant leakage risks',
    machineCheck: 'cross-tenant isolation regression suite passes (in api suite)',
    suiteIds: ['api'],
  },
  {
    id: 'unaudited-mutations',
    condition: 'Known unaudited mutation paths',
    machineCheck: null,
    humanAttestation: 'mutation audit coverage reviewed — no known unaudited mutation paths',
  },
  {
    id: 'security-exceptions',
    condition: 'Known security or isolation exceptions',
    machineCheck: 'security smoke and authz boundary suites pass (in api suite)',
    suiteIds: ['api'],
  },
  {
    id: 'production-only-logic',
    condition: 'Production-only logic or shortcuts',
    machineCheck: null,
    humanAttestation: 'no production-only shortcuts or environment-dependent behavior known',
  },
  {
    id: 'feature-availability',
    condition: 'Features exposed without explicit availability decisions',
    machineCheck: null,
    humanAttestation: 'every reachable feature has an explicit availability decision',
  },
];

function collectEvidence() {
  const evidenceIndex = args.indexOf('--evidence');
  if (evidenceIndex !== -1) {
    return JSON.parse(readFileSync(args[evidenceIndex + 1], 'utf8'));
  }
  const evidence = { suites: {}, attestations: {} };
  if (args.includes('--run-suites')) {
    for (const suite of manifest.suites) {
      if (!suite.releaseBlocking || suite.status) continue;
      process.stderr.write(`running ${suite.id}...\n`);
      try {
        execSync(suite.command, { cwd: root, stdio: 'pipe', timeout: 30 * 60 * 1000 });
        evidence.suites[suite.id] = { passed: true, detail: 'exit 0' };
      } catch (error) {
        evidence.suites[suite.id] = { passed: false, detail: `exit ${error.status ?? '?'}` };
      }
    }
  }
  return evidence;
}

const evidence = collectEvidence();
const lines = [];
const json = {
  generatedAt: new Date().toISOString(),
  generator: 'tooling/release-readiness.mjs',
  governance: 'docs/architecture/blueprints/320-domain-af-release-readiness-governance.md',
  revision: {
    sha: git('rev-parse HEAD'),
    branch: git('rev-parse --abbrev-ref HEAD'),
    tree: git('status --porcelain') ? 'dirty' : 'clean',
  },
  suites: [],
  hardBlocks: [],
  pendingScopes: [],
};

let blocked = false;

lines.push('# Release Readiness Verification Report');
lines.push('');
lines.push(`Generated: ${json.generatedAt}`);
lines.push(
  `Revision: \`${json.revision.sha}\` on \`${json.revision.branch}\` (tree ${json.revision.tree})`,
);
lines.push('');
lines.push('## Suite evidence');
lines.push('');
lines.push('| suite | tier | release-blocking | result | detail |');
lines.push('|---|---|---|---|---|');

for (const suite of manifest.suites) {
  const result = evidence.suites?.[suite.id];
  let outcome;
  if (suite.status) {
    outcome = 'PENDING';
    json.pendingScopes.push(`${suite.id}: ${suite.status}`);
  } else if (!result) {
    outcome = 'NO EVIDENCE';
  } else {
    outcome = result.passed ? 'PASS' : 'FAIL';
  }
  const row = {
    id: suite.id,
    tier: suite.tier,
    releaseBlocking: suite.releaseBlocking,
    outcome,
    detail: result?.detail ?? suite.status ?? 'not executed',
  };
  json.suites.push(row);
  lines.push(
    `| ${suite.id} | ${suite.tier} | ${suite.releaseBlocking ? 'yes' : 'no'} | ${outcome} | ${row.detail} |`,
  );
  if (suite.releaseBlocking && outcome !== 'PASS' && outcome !== 'PENDING') blocked = true;
  if (suite.releaseBlocking && outcome === 'PENDING') blocked = true;
}

lines.push('');
lines.push('## Automatic no-go conditions (Domain AF §6)');
lines.push('');
lines.push('| condition | evaluation | outcome |');
lines.push('|---|---|---|');

for (const block of HARD_BLOCKS) {
  let outcome;
  let evaluation;
  if (block.machineCheck) {
    const suites = block.suiteIds.map((id) => json.suites.find((s) => s.id === id));
    const failing = suites.filter((s) => !s || s.outcome !== 'PASS');
    evaluation = `machine: ${block.machineCheck}`;
    outcome = failing.length === 0 ? 'clear' : 'BLOCKED';
    if (failing.length > 0) blocked = true;
  } else {
    const attestation = evidence.attestations?.[block.id];
    evaluation = `human: ${block.humanAttestation}`;
    if (attestation?.attested) {
      outcome = `attested by ${attestation.by ?? 'unknown'}`;
    } else {
      outcome = 'BLOCKED — no attestation (silence is not approval)';
      blocked = true;
    }
  }
  json.hardBlocks.push({ id: block.id, condition: block.condition, evaluation, outcome });
  lines.push(`| ${block.condition} | ${evaluation} | ${outcome} |`);
}

if (json.pendingScopes.length > 0) {
  lines.push('');
  lines.push('## Pending verification scopes');
  lines.push('');
  for (const scope of json.pendingScopes) lines.push(`- ${scope}`);
}

lines.push('');
json.verdict = blocked ? 'NO-GO' : 'GO';
lines.push(`## Verdict: **${json.verdict}**`);
lines.push('');
lines.push(
  json.verdict === 'GO'
    ? 'All release-blocking suites pass and every automatic no-go condition is clear or attested.'
    : 'Release is blocked. Resolve failing suites, pending scopes, or missing attestations; urgency does not override these blocks.',
);
lines.push('');
lines.push(
  'This report is evidence of evaluation, not approval. The release decision itself must be explicit, binary, and recorded by the accountable decision authority.',
);

mkdirSync(join(root, 'docs/release'), { recursive: true });
const stamp = json.generatedAt.replace(/[:.]/g, '-').slice(0, 19);
writeFileSync(join(root, `docs/release/readiness-${stamp}.md`), lines.join('\n') + '\n');
writeFileSync(
  join(root, `docs/release/readiness-${stamp}.json`),
  JSON.stringify(json, null, 2) + '\n',
);
writeFileSync(
  join(root, 'docs/release/readiness-latest.json'),
  JSON.stringify(json, null, 2) + '\n',
);
console.log(lines.join('\n'));
process.exit(0);
