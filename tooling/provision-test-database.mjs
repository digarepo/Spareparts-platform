#!/usr/bin/env node
// Deterministic test-database provisioning for local development and CI.
//
// Steps (all idempotent):
//   1. create the test database if missing (privileged connection)
//   2. prisma migrate deploy against the test database (privileged)
//   3. apply every numerically prefixed packages/db/rls/[0-9]*.sql file in
//      lexical order (privileged), per docs/ops/deployment-runbook.md
//   4. create the restricted test login role (NOSUPERUSER NOBYPASSRLS) with
//      membership in spareparts_app, per docs/engineering/TESTING-PRINCIPLES.md
//
// Inputs:
//   TEST_DATABASE_URL   restricted-role URL, e.g.
//                       postgresql://test_spareparts:test_spareparts@host:5434/test_spareparts
//                       (its path is the database, its user is the login role)
//   SEED_DATABASE_URL   privileged migration-role URL pointing at the same
//                       test database. Falls back to DATABASE_URL repointed
//                       at the test database path (same rule as the vitest harness).
//
// The privileged principal performs migrations and RLS bootstrap only; the
// application never uses it, per the deployment runbook operating model.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function fail(message) {
  console.error(`provision-test-database: ${message}`);
  process.exit(1);
}

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) fail('TEST_DATABASE_URL is required');

const parsedTest = new URL(testUrl);
const testDbName = decodeURIComponent(parsedTest.pathname.slice(1));
const roleName = decodeURIComponent(parsedTest.username);
const rolePassword = decodeURIComponent(parsedTest.password);
if (!testDbName || !roleName)
  fail('TEST_DATABASE_URL must include user, password, and database path');

let privilegedUrl = process.env.SEED_DATABASE_URL;
if (!privilegedUrl) {
  const devUrl = process.env.DATABASE_URL;
  if (!devUrl)
    fail('SEED_DATABASE_URL or DATABASE_URL is required for the privileged migration role');
  privilegedUrl = devUrl.replace(/\/[^/?]+(\?.*)?$/, `/${testDbName}`);
}

function maintenanceUrl() {
  const u = new URL(privilegedUrl);
  u.pathname = '/postgres';
  u.search = '';
  return u.toString();
}

function dbUrl() {
  const u = new URL(privilegedUrl);
  u.pathname = `/${testDbName}`;
  u.search = '';
  return u.toString();
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

function ident(name) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) fail(`unsafe identifier: ${name}`);
  return `"${name}"`;
}

async function ensureDatabase() {
  await withClient(maintenanceUrl(), async (client) => {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      testDbName,
    ]);
    if (existing.rowCount === 0) {
      console.log(`creating database ${testDbName}`);
      await client.query(`CREATE DATABASE ${ident(testDbName)}`);
    } else {
      console.log(`database ${testDbName} exists`);
    }
  });
}

function sleepMs(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function prisma(args) {
  execFileSync('npx', ['prisma', ...args, '--config', 'packages/db/prisma.config.ts'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: dbUrl() },
  });
}

function prismaWithCatalogRetry(args) {
  // Concurrent developers or worktrees may apply the same idempotent RLS
  // catalog changes. Postgres can report "tuple concurrently updated" for
  // those overlapping catalog writes even though both writers agree. Retry
  // the committed/no-op outcome instead of making local provisioning flaky.
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      prisma(args);
      return;
    } catch (error) {
      if (attempt === 5) throw error;
      console.log(`retrying ${args.join(' ')} after concurrent catalog update`);
      sleepMs(500 * attempt);
    }
  }
}

async function queryWithCatalogRetry(client, sql, values = []) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await client.query(sql, values);
    } catch (error) {
      if (!/tuple concurrently updated/.test(error?.message ?? '') || attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw new Error('unreachable catalog retry state');
}

function applyMigrations() {
  console.log('applying prisma migrations');
  prisma(['migrate', 'deploy', '--schema', 'packages/db/prisma/schema.prisma']);
}

function applyReferenceData() {
  // Static operational vocabulary (status lookups) every FK-dependent flow
  // needs; idempotent via ON CONFLICT. Applying it here removes the implicit
  // cross-spec ordering hazard where the first spec to need a status row
  // relied on whichever earlier spec happened to seed it.
  console.log('applying ops/reference-data.sql');
  prisma(['db', 'execute', '--file', resolve(root, 'packages/db/ops/reference-data.sql')]);
}

function applyRls() {
  const rlsDir = resolve(root, 'packages/db/rls');
  const files = readdirSync(rlsDir)
    .filter((name) => /^[0-9].*\.sql$/.test(name))
    .sort();
  console.log(`applying ${files.length} RLS files in lexical order`);
  for (const file of files) {
    prismaWithCatalogRetry(['db', 'execute', '--file', resolve(rlsDir, file)]);
  }
}

// Tables whose RLS files grant spareparts_app ordinary DML without DELETE.
// Derived from the canonical files so the harness mirrors the intended
// privilege design instead of hardcoding table names.
function noDeleteTables() {
  const rlsDir = resolve(root, 'packages/db/rls');
  const tables = new Set();
  for (const file of readdirSync(rlsDir).filter((n) => /^[0-9].*\.sql$/.test(n))) {
    const src = readFileSync(resolve(rlsDir, file), 'utf8');
    for (const match of src.matchAll(
      /GRANT\s+([A-Z,\s]+?)\s+ON\s+(?:TABLE\s+)?"?([A-Za-z_0-9]+)"?\s+TO\s+spareparts_app/g,
    )) {
      const privileges = match[1].toUpperCase();
      if (privileges.includes('SELECT') && !privileges.includes('DELETE')) {
        tables.add(match[2]);
      } else if (privileges.includes('DELETE')) {
        tables.delete(match[2]);
      }
    }
  }
  return tables;
}

async function ensureRestrictedRole() {
  await withClient(dbUrl(), async (client) => {
    const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [roleName]);
    if (existing.rowCount === 0) {
      console.log(`creating restricted role ${roleName}`);
      const literal = rolePassword.replace(/'/g, "''");
      await client.query(
        `CREATE ROLE ${ident(roleName)} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${literal}'`,
      );
    } else {
      console.log(`role ${roleName} exists; ensuring posture`);
      await queryWithCatalogRetry(
        client,
        `ALTER ROLE ${ident(roleName)} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
      );
    }
    // Membership grants are idempotent in Postgres (duplicate grant is a no-op).
    await queryWithCatalogRetry(client, `GRANT spareparts_app TO ${ident(roleName)}`);
    await queryWithCatalogRetry(client, `GRANT USAGE ON SCHEMA public TO ${ident(roleName)}`);
    // Ordinary DML + sequence usage on fixture tables, excluding the prisma
    // migration ledger (docs/engineering/TESTING-PRINCIPLES.md). DELETE is
    // deliberately narrower than the other privileges: tables whose RLS files
    // grant spareparts_app SELECT/INSERT/UPDATE but not DELETE (for example
    // customer_addresses, where deletion is archival-only by design) must not
    // gain physical-delete ability through the harness, or boundary tests that
    // expect privilege-level rejection silently pass rows instead.
    const restrictedTables = noDeleteTables();
    const tables = await client.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    for (const row of tables.rows) {
      const privileges = restrictedTables.has(row.tablename)
        ? 'SELECT, INSERT, UPDATE'
        : 'SELECT, INSERT, UPDATE, DELETE';
      await queryWithCatalogRetry(
        client,
        `GRANT ${privileges} ON TABLE ${ident(row.tablename)} TO ${ident(roleName)}`,
      );
    }
    const sequences = await client.query(
      `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'`,
    );
    for (const row of sequences.rows) {
      await queryWithCatalogRetry(
        client,
        `GRANT USAGE ON SEQUENCE ${ident(row.sequencename)} TO ${ident(roleName)}`,
      );
    }
  });
}

async function verify() {
  const client = new pg.Client({ connectionString: testUrl });
  try {
    await client.connect();
    await client.query('SELECT 1');
    console.log('restricted role connects successfully');
  } catch (error) {
    fail(`restricted role cannot connect: ${error.message}`);
  } finally {
    await client.end().catch(() => {});
  }
}

await ensureDatabase();
applyMigrations();
applyRls();
applyReferenceData();
await ensureRestrictedRole();
await verify();
console.log('test database provisioned');
