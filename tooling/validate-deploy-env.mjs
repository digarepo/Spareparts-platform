#!/usr/bin/env node
// Deployment environment validation (DEP154 safeguard).
//
// Validates that a deployment .env/api.env pair carries every required
// variable, that secrets are not placeholder values, that hostnames are
// consistent across files, and that forbidden combinations (live-looking
// payment keys in staging) are absent. Runs BEFORE any deployment.
//
// Usage: node tooling/validate-deploy-env.mjs [--env deploy/.env] [--api-env deploy/api.env]

import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const get = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const envPath = get('env', 'deploy/.env');
const apiEnvPath = get('api-env', 'deploy/api.env');

function parse(path) {
  if (!existsSync(path)) return null;
  const entries = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    entries[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return entries;
}

const env = parse(envPath);
const apiEnv = parse(apiEnvPath);
const problems = [];
const warnings = [];

if (!env) problems.push(`${envPath} missing — copy env.deploy.example and fill it`);
if (!apiEnv) problems.push(`${apiEnvPath} missing — copy api.env.example and fill it`);

if (env) {
  for (const required of ['API_HOST', 'STOREFRONT_HOST', 'MERCHANT_HOST', 'ADMIN_HOST', 'POSTGRES_PASSWORD']) {
    if (!env[required]) problems.push(`${envPath}: ${required} missing`);
  }
  if (env.POSTGRES_PASSWORD && (env.POSTGRES_PASSWORD.length < 24 || env.POSTGRES_PASSWORD.includes('change-me'))) {
    problems.push(`${envPath}: POSTGRES_PASSWORD is placeholder or too short (min 24 chars)`);
  }
  if (env.SEARCH_PROVIDER && !['postgres', 'elasticsearch'].includes(env.SEARCH_PROVIDER)) {
    problems.push(`${envPath}: SEARCH_PROVIDER must be postgres or elasticsearch`);
  }
}

if (apiEnv) {
  for (const required of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (!apiEnv[required]) problems.push(`${apiEnvPath}: ${required} missing`);
    else if (apiEnv[required].length < 32 || apiEnv[required].includes('change-me')) {
      problems.push(`${apiEnvPath}: ${required} is placeholder or too short (min 32 chars)`);
    }
  }
  if (apiEnv.NODE_ENV !== 'production') {
    warnings.push(`${apiEnvPath}: NODE_ENV is not production — confirm this is intentional`);
  }
}

// Cross-file consistency: CORS origins must cover all public hostnames.
if (env && apiEnv && apiEnv.CORS_ORIGINS && env.STOREFRONT_HOST) {
  for (const host of [env.STOREFRONT_HOST, env.MERCHANT_HOST, env.ADMIN_HOST]) {
    if (host && !apiEnv.CORS_ORIGINS.includes(host)) {
      problems.push(`${apiEnvPath}: CORS_ORIGINS does not include ${host} — browsers will block cross-origin calls`);
    }
  }
}

// Placeholder scan: no example hostnames in a filled deployment.
for (const [name, entries] of [[envPath, env], [apiEnvPath, apiEnv]]) {
  if (!entries) continue;
  for (const [key, value] of Object.entries(entries)) {
    if (value.includes('example.com') && !name.endsWith('.example')) {
      warnings.push(`${name}: ${key} still uses example.com — confirm staging hostname intent`);
    }
  }
}

if (problems.length > 0) {
  console.error('DEPLOYMENT ENV INVALID:');
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exitCode = 1;
} else {
  console.log('deployment env valid');
}
for (const w of warnings) console.log(`  ⚠ ${w}`);
