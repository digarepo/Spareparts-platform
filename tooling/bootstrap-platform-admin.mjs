#!/usr/bin/env node
// First platform-admin bootstrap for an empty deployment.
//
// This is exceptional access-governance provisioning, not an application
// shortcut. It runs once with the privileged migration/provisioning database
// connection, creates the first platform account with the platform_admin
// role, and issues a normal single-use staff invitation token. The invitee
// sets their own password through the public acceptance endpoint; this script
// never creates or handles a password hash.
//
// Required environment:
//   BOOTSTRAP_DATABASE_URL       privileged provisioning connection
//   BOOTSTRAP_PLATFORM_EMAIL     email for the first platform administrator
//   PLATFORM_ADMIN_URL           admin origin used to build the acceptance link
//   BOOTSTRAP_CONFIRM            exact value BOOTSTRAP_PLATFORM_ADMIN
//
// The script refuses to run when any platform account already exists. Later
// staff invitations must use the governed platform-admin UI. Lockout recovery
// is a documented break-glass procedure, not casual repetition of this script.

import { createHash, randomBytes } from 'node:crypto';
import { ulid } from 'ulid';

const databaseUrl = process.env.BOOTSTRAP_DATABASE_URL;
const email = process.env.BOOTSTRAP_PLATFORM_EMAIL?.trim().toLowerCase();
const adminUrl = process.env.PLATFORM_ADMIN_URL?.replace(/\/+$/, '');
const confirm = process.env.BOOTSTRAP_CONFIRM;
const reason = process.env.BOOTSTRAP_REASON?.trim() || 'initial platform administrator bootstrap';

function fail(message) {
  console.error(`bootstrap-platform-admin: ${message}`);
  process.exit(1);
}

if (confirm !== 'BOOTSTRAP_PLATFORM_ADMIN') {
  fail('set BOOTSTRAP_CONFIRM=BOOTSTRAP_PLATFORM_ADMIN to acknowledge exceptional provisioning');
}
if (!databaseUrl) fail('BOOTSTRAP_DATABASE_URL is required');
if (!email || !/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 320) {
  fail('BOOTSTRAP_PLATFORM_EMAIL must be a valid email address');
}
if (!adminUrl || !/^https?:\/\//.test(adminUrl)) {
  fail('PLATFORM_ADMIN_URL must be an absolute HTTP or HTTPS URL');
}

const { Client } = await import('pg');
const client = new Client({ connectionString: databaseUrl });

const identityId = ulid();
const accountId = ulid();
const accountRoleId = ulid();
const invitationId = ulid();
const governanceEventId = ulid();
const correlationId = ulid();
const inviteToken = randomBytes(32).toString('base64url');
const inviteTokenHash = createHash('sha256').update(inviteToken).digest('hex');

try {
  await client.connect();
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtext('platform-admin-bootstrap'))");

  const existing = await client.query(
    `SELECT count(*)::int AS count FROM "Account" WHERE "scopeCode" = 'platform'`,
  );
  if (existing.rows[0]?.count !== 0) {
    throw new Error(
      'platform accounts already exist; use governed staff invitations or the break-glass procedure',
    );
  }

  const role = await client.query(
    `SELECT code FROM "Role" WHERE code = 'platform_admin' AND "scopeCode" = 'platform'`,
  );
  if (role.rowCount !== 1) {
    throw new Error('platform_admin role is missing; apply ops/platform-staff-roles.sql first');
  }

  await client.query(
    `INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt")
     VALUES ($1, $2, 'active', now(), now())`,
    [identityId, email],
  );
  await client.query(
    `INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt")
     VALUES ($1, $2, 'platform', NULL, 'active', now(), now())`,
    [accountId, identityId],
  );
  await client.query(
    `INSERT INTO "staff_invitation_tokens"
       (id, token_hash, identity_id, account_id, expires_at, created_by_account_id)
     VALUES ($1, $2, $3, $4, now() + interval '7 days', $4)`,
    [invitationId, inviteTokenHash, identityId, accountId],
  );
  await client.query(
    `INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt")
     VALUES ($1, $2, 'platform_admin', $2, $3, now())`,
    [accountRoleId, accountId, reason],
  );
  await client.query(
    `INSERT INTO "staff_governance_events"
       (id, account_id, actor_account_id, action, reason, correlation_id)
     VALUES ($1, $2, $2, 'invite_staff_account', $3, $4)`,
    [governanceEventId, accountId, reason, correlationId],
  );
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await client.end().catch(() => undefined);
}

console.log('platform administrator bootstrap created');
console.log(`accountId=${accountId}`);
console.log(`correlationId=${correlationId}`);
console.log('invite token expires in 7 days and works once');
console.log(`inviteUrl=${adminUrl}/invite/accept?token=${encodeURIComponent(inviteToken)}`);
