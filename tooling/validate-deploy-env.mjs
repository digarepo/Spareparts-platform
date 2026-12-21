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
  for (const required of [
    'API_HOST',
    'STOREFRONT_HOST',
    'MERCHANT_HOST',
    'ADMIN_HOST',
    'POSTGRES_PASSWORD',
  ]) {
    if (!env[required]) problems.push(`${envPath}: ${required} missing`);
  }
  if (
    env.POSTGRES_PASSWORD &&
    (env.POSTGRES_PASSWORD.length < 24 || env.POSTGRES_PASSWORD.includes('change-me'))
  ) {
    problems.push(`${envPath}: POSTGRES_PASSWORD is placeholder or too short (min 24 chars)`);
  }
  // Runtime database principal (DEP154 alignment): the API must never use
  // the provisioning superuser — superusers bypass row level security.
  if (!env.APP_DB_PASSWORD) {
    problems.push(`${envPath}: APP_DB_PASSWORD missing — the API runtime role secret is required`);
  } else if (env.APP_DB_PASSWORD.length < 24 || env.APP_DB_PASSWORD.includes('change-me')) {
    problems.push(`${envPath}: APP_DB_PASSWORD is placeholder or too short (min 24 chars)`);
  }
  if (
    env.APP_DB_PASSWORD &&
    env.POSTGRES_PASSWORD &&
    env.APP_DB_PASSWORD === env.POSTGRES_PASSWORD
  ) {
    problems.push(
      `${envPath}: APP_DB_PASSWORD must differ from POSTGRES_PASSWORD — distinct principals, distinct secrets`,
    );
  }
  if (env.APP_DB_USER && env.POSTGRES_USER && env.APP_DB_USER === env.POSTGRES_USER) {
    problems.push(
      `${envPath}: APP_DB_USER must differ from POSTGRES_USER — the runtime role must not be the provisioning superuser (it would bypass all RLS tenant isolation)`,
    );
  }
  if (env.SEARCH_PROVIDER && !['postgres', 'elasticsearch'].includes(env.SEARCH_PROVIDER)) {
    problems.push(`${envPath}: SEARCH_PROVIDER must be postgres or elasticsearch`);
  }

  // Release image references must be explicit and immutable enough for
  // rollback evidence. Digest references are preferred; commit-SHA tags are
  // accepted for reviewed release candidates and the documented offline
  // fallback. Mutable tags, implicit latest tags and unfilled placeholders
  // are never valid deployment inputs.
  const imagePackages = {
    API_IMAGE: 'spareparts-api',
    STOREFRONT_IMAGE: 'spareparts-storefront',
    MERCHANT_IMAGE: 'spareparts-merchant-dashboard',
    ADMIN_IMAGE: 'spareparts-platform-admin',
  };
  for (const [variable, packageName] of Object.entries(imagePackages)) {
    const value = env[variable];
    if (!value) {
      problems.push(
        `${envPath}: ${variable} missing — an explicit approved image reference is required`,
      );
      continue;
    }
    const accepted = new RegExp(
      `^(?:ghcr\\.io/digarepo/)?${packageName}(?::(?:[a-f0-9]{12}|[a-f0-9]{40})|@sha256:[a-f0-9]{64})$`,
    );
    if (!accepted.test(value)) {
      problems.push(
        `${envPath}: ${variable} must use an immutable digest or commit-SHA tag for ${packageName}; mutable tags and placeholders are invalid`,
      );
    }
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
  for (const required of [
    'CHECKOUT_PRICE_TAX_TREATMENT',
    'CHECKOUT_VAT_RATE',
    'CHECKOUT_SHIPPING_FLAT_AMOUNT',
    'CHECKOUT_SHIPPING_FREE_THRESHOLD',
  ]) {
    if (!apiEnv[required]) problems.push(`${apiEnvPath}: ${required} missing`);
  }
  if (
    apiEnv.CHECKOUT_PRICE_TAX_TREATMENT &&
    !['inclusive', 'exclusive'].includes(apiEnv.CHECKOUT_PRICE_TAX_TREATMENT)
  ) {
    problems.push(`${apiEnvPath}: CHECKOUT_PRICE_TAX_TREATMENT must be inclusive or exclusive`);
  }
  for (const decimal of [
    'CHECKOUT_VAT_RATE',
    'CHECKOUT_SHIPPING_FLAT_AMOUNT',
    'CHECKOUT_SHIPPING_FREE_THRESHOLD',
  ]) {
    const value = apiEnv[decimal];
    const disabledAllowed =
      decimal === 'CHECKOUT_SHIPPING_FREE_THRESHOLD' && value.toLowerCase() === 'disabled';
    if (value && !disabledAllowed && !/^\d+(\.\d+)?$/.test(value)) {
      problems.push(`${apiEnvPath}: ${decimal} must be a non-negative decimal string`);
    }
  }
  if (apiEnv.CHECKOUT_VAT_RATE && Number(apiEnv.CHECKOUT_VAT_RATE) > 1) {
    problems.push(`${apiEnvPath}: CHECKOUT_VAT_RATE must not be greater than 1`);
  }

  // Payment driver (fail-closed production boot contract, verified): the
  // sandbox driver is banned in production. 'disabled' is the explicit
  // no-online-payment staging mode and needs no provider credentials;
  // 'chapa'/'telebirr' require complete provider configuration.
  const driver = apiEnv.PAYMENT_PROVIDER_DRIVER;
  if (!driver) {
    problems.push(
      `${apiEnvPath}: PAYMENT_PROVIDER_DRIVER missing — production boot fails closed without it`,
    );
  } else if (driver === 'sandbox') {
    problems.push(
      `${apiEnvPath}: PAYMENT_PROVIDER_DRIVER=sandbox is refused in production — use disabled, chapa or telebirr`,
    );
  } else if (driver === 'disabled') {
    warnings.push(
      `${apiEnvPath}: PAYMENT_PROVIDER_DRIVER=disabled — online payments intentionally off; switch to chapa or telebirr for DEP156 payment validation`,
    );
  } else if (driver === 'telebirr') {
    for (const required of [
      'TELEBIRR_FABRIC_APP_ID',
      'TELEBIRR_APP_SECRET',
      'TELEBIRR_MERCHANT_APP_ID',
      'TELEBIRR_MERCHANT_CODE',
      'TELEBIRR_NOTIFY_URL',
    ]) {
      if (!apiEnv[required]) {
        problems.push(`${apiEnvPath}: ${required} missing for PAYMENT_PROVIDER_DRIVER=telebirr`);
      }
    }
    for (const keyPair of [
      ['TELEBIRR_PRIVATE_KEY', 'TELEBIRR_PRIVATE_KEY_PATH'],
      ['TELEBIRR_PUBLIC_KEY', 'TELEBIRR_PUBLIC_KEY_PATH'],
    ]) {
      if (!apiEnv[keyPair[0]] && !apiEnv[keyPair[1]]) {
        problems.push(
          `${apiEnvPath}: ${keyPair[0]} or ${keyPair[1]} required for PAYMENT_PROVIDER_DRIVER=telebirr`,
        );
      }
    }
  } else if (driver === 'chapa') {
    if (apiEnv.CHAPA_ENVIRONMENT !== 'test') {
      problems.push(
        `${apiEnvPath}: CHAPA_ENVIRONMENT must be test for staging (live requires separate approval)`,
      );
    }
    const key = apiEnv.CHAPA_PRIVATE_KEY ?? '';
    if (!key.startsWith('CHAPA_TEST_') || key.includes('replace-with')) {
      problems.push(
        `${apiEnvPath}: CHAPA_PRIVATE_KEY must be a real provider sandbox key with the CHAPA_TEST_ prefix`,
      );
    }
    if (
      (apiEnv.CHAPA_WEBHOOK_SECRET ?? '').length < 24 ||
      (apiEnv.CHAPA_WEBHOOK_SECRET ?? '').includes('change-me')
    ) {
      problems.push(
        `${apiEnvPath}: CHAPA_WEBHOOK_SECRET is placeholder or too short (min 24 chars)`,
      );
    }
  } else {
    problems.push(
      `${apiEnvPath}: PAYMENT_PROVIDER_DRIVER=${driver} is not a registered provider — the API refuses to start`,
    );
  }
}

// Cross-file consistency: CORS origins must cover all public hostnames.
if (env && apiEnv && apiEnv.CORS_ORIGINS && env.STOREFRONT_HOST) {
  for (const host of [env.STOREFRONT_HOST, env.MERCHANT_HOST, env.ADMIN_HOST]) {
    if (host && !apiEnv.CORS_ORIGINS.includes(host)) {
      problems.push(
        `${apiEnvPath}: CORS_ORIGINS does not include ${host} — browsers will block cross-origin calls`,
      );
    }
  }
}

// Placeholder scan: no example hostnames in a filled deployment.
for (const [name, entries] of [
  [envPath, env],
  [apiEnvPath, apiEnv],
]) {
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
