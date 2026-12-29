/**
 * Development-only platform administrator fixture.
 *
 * @remarks
 * Creates (idempotently) a fully enrolled platform administrator so the
 * authenticated admin shell can be verified interactively in local
 * development. The credentials are documented dev fixture values matching
 * the e2e fixtures; they must never exist outside local development.
 *
 * The fixture satisfies every enforced gate in one step: password not
 * forced to change, staff profile complete, MFA enabled with the
 * deterministic RFC 6238 fixture secret `JBSWY3DPEHPK3PXP` (the same
 * base32 'Hello!' value the e2e suites use), so any authenticator app or
 * the documented generator can produce valid codes.
 *
 * Usage: npm run db:seed:platform-admin --workspace=@spareparts/db
 * Refuses to run against anything but a localhost database URL.
 */

import { createHmac } from 'node:crypto';

import argon2 from 'argon2';
import { ulid } from 'ulid';

import { createPrismaClient } from '../client';

/** Documented dev fixture credential, matching tenant fixture conventions. */
export const DEV_PLATFORM_ADMIN_EMAIL = 'dev-admin@spareparts-platform.test';
export const DEV_PLATFORM_ADMIN_PASSWORD = 'E2eDevPassword123!';
/** base32 'Hello!' — the same deterministic TOTP fixture the e2e suites use. */
export const DEV_PLATFORM_ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index === -1) throw new Error(`Invalid base32 character: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

/** RFC 6238 TOTP for the documented fixture secret. */
export function devFixtureTotpCode(at: Date = new Date()): string {
  const step = Math.floor(at.getTime() / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(DEV_PLATFORM_ADMIN_TOTP_SECRET))
    .update(buffer)
    .digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const code =
    ((digest[offset]! & 0x7f) << 24) |
    (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) |
    digest[offset + 3]!;
  return String(code % 1_000_000).padStart(6, '0');
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  if (!/localhost|127\.0\.0\.1/.test(databaseUrl)) {
    throw new Error(
      'The dev platform admin fixture only runs against a localhost database. Refusing.',
    );
  }
  const db = createPrismaClient(databaseUrl);
  await db.$connect();
  try {
    const existing = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Identity" WHERE email = ${DEV_PLATFORM_ADMIN_EMAIL} LIMIT 1`;

    const identityId = existing[0]?.id ?? ulid();
    const accountId = ulid();
    const passwordHash = await argon2.hash(DEV_PLATFORM_ADMIN_PASSWORD);

    if (existing.length === 0) {
      await db.$executeRaw`
        INSERT INTO "Identity" (id, email, "createdAt", "updatedAt") VALUES
          (${identityId}, ${DEV_PLATFORM_ADMIN_EMAIL}, now(), now())`;
    }

    const credentialCount = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM "PasswordCredential" WHERE "identityId" = ${identityId}`;
    if (Number(credentialCount[0]?.count ?? 0) === 0) {
      await db.$executeRaw`
        INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, "must_change", "createdAt", "updatedAt") VALUES
          (${identityId}, ${passwordHash}, 'argon2id', false, now(), now())`;
    }

    const accountRows = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Account" WHERE "identityId" = ${identityId} AND "scopeCode" = 'platform' LIMIT 1`;
    let resolvedAccountId = accountRows[0]?.id ?? accountId;
    if (accountRows.length === 0) {
      await db.$executeRaw`
        INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
          (${accountId}, ${identityId}, 'platform', NULL, 'active', now(), now())`;
    }

    const roleRows = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM "AccountRole" WHERE "accountId" = ${resolvedAccountId} AND "roleCode" = 'platform_admin'`;
    if (Number(roleRows[0]?.count ?? 0) === 0) {
      await db.$executeRaw`
        INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedAt", "assignedBy", reason) VALUES
          (${ulid()}, ${resolvedAccountId}, 'platform_admin', now(), 'dev-platform-admin-fixture', 'Development fixture provisioning')`;
    }

    const profileRows = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM staff_profiles WHERE account_id = ${resolvedAccountId}`;
    if (Number(profileRows[0]?.count ?? 0) === 0) {
      await db.$executeRaw`
        INSERT INTO staff_profiles (account_id, first_name, last_name, created_at, updated_at) VALUES
          (${resolvedAccountId}, 'Dev', 'Administrator', now(), now())`;
    }

    const mfaRows = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM mfa_enrollments WHERE identity_id = ${identityId} AND status = 'enabled'`;
    if (Number(mfaRows[0]?.count ?? 0) === 0) {
      await db.$executeRaw`
        INSERT INTO mfa_enrollments (id, identity_id, secret, status, enrolled_at, confirmed_at) VALUES
          (${ulid()}, ${identityId}, ${DEV_PLATFORM_ADMIN_TOTP_SECRET}, 'enabled', now(), now())`;
    }

    // eslint-disable-next-line no-console
    console.log(
      `Dev platform admin fixture ready: ${DEV_PLATFORM_ADMIN_EMAIL} (idempotent, all gates satisfied)`,
    );
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    // eslint-disable-next-line no-console
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
