import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';
import { PasswordService } from '../src/infrastructure/password.service';
import { base32Decode, generateTotpSecret } from '../src/infrastructure/totp';
import { createHmac } from 'node:crypto';

/** Generates the current RFC 6238 time-step code for a base32 secret. */
function currentTotpCode(secret: string): string {
  const key = base32Decode(secret);
  const step = Math.floor(Date.now() / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

/**
 * Support-tools actor-target authorization hardening regression suite.
 *
 * Covers the matrix documented in
 * docs/architecture/staff-identity-and-access.md section 7a:
 *
 *   - support actors can never reset credentials, reset MFA, or revoke
 *     sessions of administrators, security administrators, peers, or
 *     themselves;
 *   - multi-role targets are classified by their highest effective
 *     privilege, so an operations+support account is unreachable for
 *     support actors;
 *   - ordinary staff (operations, auditor) remain the legitimate support
 *     target population;
 *   - governors retain full reach except self-targeting and the last
 *     active platform administrator;
 *   - credential-affecting actions require step-up authentication;
 *   - every rejection writes a `<action>_denied` governance record and
 *     creates no credential, MFA, session, or account-state mutation.
 *
 * Fixtures use the canonical role codes because the lockout protection is
 * defined over the platform_admin role, but the actor/target capability
 * classification is always permission-derived, never name-derived.
 */

type FixtureAccount = {
  identityId: string;
  accountId: string;
  email: string;
  password: string;
  token: string;
  mfaSecret?: string;
};

describe('Support-tools authorization hardening E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const accounts: Record<string, FixtureAccount> = {};
  const passwordService = new PasswordService();

  async function createAccount(
    key: string,
    roleCodes: string[],
    options: { password?: string; status?: string; mfa?: boolean } = {},
  ): Promise<FixtureAccount> {
    const identityId = ulid();
    const accountId = ulid();
    const email = `stah-${key}@example.com`;
    const password = options.password ?? `pass-${key}-123456`;
    const credential = await passwordService.hashPassword(password);
    await privileged.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${identityId}, ${email}, 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${accountId}, ${identityId}, 'platform', null, ${options.status ?? 'active'}, now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, must_change, last_changed_at, "createdAt", "updatedAt") VALUES
        (${identityId}, ${credential.hash}, 'argon2id', false, now(), now(), now())`;
    for (const roleCode of roleCodes) {
      await privileged.$executeRaw`
        INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
          (${ulid()}, ${accountId}, ${roleCode}, ${accountId}, 'stah fixture', now())`;
    }
    let mfaSecret: string | undefined;
    if (options.mfa) {
      mfaSecret = generateTotpSecret();
      await privileged.$executeRaw`
        INSERT INTO mfa_enrollments (id, identity_id, secret, status, enrolled_at, confirmed_at) VALUES
          (${ulid().slice(0, 26)}, ${identityId}, ${mfaSecret}, 'enabled', now(), now())`;
    }
    const tokens = new TokenService();
    const token = await tokens.generateAccessToken({ identityId, accountId, scope: 'platform' });
    const fixture = { identityId, accountId, email, password, token, mfaSecret };
    accounts[key] = fixture;
    return fixture;
  }

  async function seedTaxonomy(): Promise<void> {
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, "createdAt", "updatedAt") VALUES
        ('act:staff', 'platform', 'act', now(), now()),
        ('act:support-tools', 'platform', 'act', now(), now()),
        ('act:profile', 'platform', 'act', now(), now()),
        ('view:staff', 'platform', 'view', now(), now()),
        ('act:tenants', 'platform', 'act', now(), now()),
        ('act:audit', 'platform', 'act', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('platform_admin', 'platform', 'Platform Admin', 'stah fixture', now(), now()),
        ('platform_security_admin', 'platform', 'Platform Security Admin', 'stah fixture', now(), now()),
        ('platform_support', 'platform', 'Platform Support', 'stah fixture', now(), now()),
        ('platform_operations', 'platform', 'Platform Operations', 'stah fixture', now(), now()),
        ('platform_auditor', 'platform', 'Platform Auditor', 'stah fixture', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    const grants: Array<[string, string]> = [
      ['platform_admin', 'act:staff'],
      ['platform_admin', 'act:support-tools'],
      ['platform_admin', 'act:profile'],
      ['platform_admin', 'act:tenants'],
      ['platform_admin', 'act:audit'],
      ['platform_admin', 'view:staff'],
      ['platform_security_admin', 'act:staff'],
      ['platform_security_admin', 'act:profile'],
      ['platform_security_admin', 'view:staff'],
      ['platform_support', 'act:support-tools'],
      ['platform_support', 'act:profile'],
      ['platform_support', 'view:staff'],
      ['platform_operations', 'act:tenants'],
      ['platform_operations', 'act:profile'],
      ['platform_operations', 'view:staff'],
      ['platform_auditor', 'act:audit'],
      ['platform_auditor', 'act:profile'],
      ['platform_auditor', 'view:staff'],
    ];
    for (const [role, permission] of grants) {
      await privileged.$executeRaw`
        INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
          (${ulid()}, ${role}, ${permission}, 'platform', 'stah fixture')
        ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    }
  }

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();

    await seedTaxonomy();

    // Actors. Two active administrators exist so the last-admin lockout
    // protection does not interfere with the general matrix; the dedicated
    // lockout tests manipulate that balance explicitly.
    await createAccount('admin1', ['platform_admin'], { mfa: true });
    await createAccount('admin2', ['platform_admin'], { mfa: true });
    await createAccount('secadmin', ['platform_security_admin'], { mfa: true });
    await createAccount('support1', ['platform_support'], { mfa: true });
    await createAccount('support2', ['platform_support'], { mfa: true });

    // Targets.
    await createAccount('operations', ['platform_operations']);
    await createAccount('auditor', ['platform_auditor']);
    await createAccount('multirole', ['platform_operations', 'platform_support']);

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  function revokeSessions(actor: FixtureAccount, targetId: string) {
    return request(server)
      .post(`/admin/staff/${targetId}/sessions/revoke`)
      .set('authorization', `Bearer ${actor.token}`)
      .send({ reason: 'matrix regression test reason' });
  }

  function resetPassword(actor: FixtureAccount, targetId: string, stepUpPassword?: string) {
    return request(server)
      .post(`/admin/staff/${targetId}/password/reset`)
      .set('authorization', `Bearer ${actor.token}`)
      .send({
        reason: 'matrix regression test reason',
        ...(stepUpPassword !== undefined ? { stepUpPassword } : {}),
        ...(actor.mfaSecret ? { stepUpMfaCode: currentTotpCode(actor.mfaSecret) } : {}),
      });
  }

  function resetMfa(
    actor: FixtureAccount,
    target: FixtureAccount,
    stepUpPassword?: string,
    confirmEmail: string = target.email,
  ) {
    return request(server)
      .post(`/admin/staff/${target.accountId}/mfa/reset`)
      .set('authorization', `Bearer ${actor.token}`)
      .send({
        confirmEmail,
        reason: 'matrix regression test reason',
        ...(stepUpPassword !== undefined ? { stepUpPassword } : {}),
        ...(actor.mfaSecret ? { stepUpMfaCode: currentTotpCode(actor.mfaSecret) } : {}),
      });
  }

  async function denialEvents(action: string, targetId: string): Promise<number> {
    const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM staff_governance_events
       WHERE account_id = ${targetId} AND action = ${action}`;
    return Number(row?.count ?? 0);
  }

  async function activeSessionCount(accountId: string): Promise<number> {
    const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM "Session"
       WHERE "accountId" = ${accountId} AND "revokedAt" IS NULL`;
    return Number(row?.count ?? 0);
  }

  async function createActiveSession(account: FixtureAccount): Promise<void> {
    await privileged.$executeRaw`
      INSERT INTO "Session" (id, "identityId", "accountId", "scopeCode", "tenantId", "tokenFamily", "expiresAt", "createdAt") VALUES
        (${ulid()}, ${account.identityId}, ${account.accountId}, 'platform', null, ${ulid()}, now() + interval '1 day', now())`;
  }

  describe('support actor target restrictions', () => {
    it('permits support to revoke sessions of ordinary operations staff', async () => {
      await createActiveSession(accounts.operations);
      const before = await activeSessionCount(accounts.operations.accountId);
      const response = await revokeSessions(
        accounts.support1,
        accounts.operations.accountId,
      ).expect(201);
      expect(response.body.revokedSessionCount).toBe(before);
      expect(await activeSessionCount(accounts.operations.accountId)).toBe(0);
      expect(
        await denialEvents('revoke_staff_sessions_denied', accounts.operations.accountId),
      ).toBe(0);
    });

    it('permits support to revoke sessions of auditor staff', async () => {
      await revokeSessions(accounts.support1, accounts.auditor.accountId).expect(201);
    });

    it('denies support revoking sessions of a platform administrator with no mutation', async () => {
      await createActiveSession(accounts.admin1);
      const sessionsBefore = await activeSessionCount(accounts.admin1.accountId);
      const denialsBefore = await denialEvents(
        'revoke_staff_sessions_denied',
        accounts.admin1.accountId,
      );

      await revokeSessions(accounts.support1, accounts.admin1.accountId).expect(403);

      expect(await activeSessionCount(accounts.admin1.accountId)).toBe(sessionsBefore);
      expect(
        await denialEvents('revoke_staff_sessions_denied', accounts.admin1.accountId),
      ).toBe(denialsBefore + 1);
    });

    it('denies support revoking sessions of a security administrator', async () => {
      await revokeSessions(accounts.support1, accounts.secadmin.accountId).expect(403);
    });

    it('denies support revoking sessions of a peer support account', async () => {
      await revokeSessions(accounts.support1, accounts.support2.accountId).expect(403);
    });

    it('denies support revoking their own sessions through the admin tool', async () => {
      await revokeSessions(accounts.support1, accounts.support1.accountId).expect(403);
      expect(
        await denialEvents('revoke_staff_sessions_denied', accounts.support1.accountId),
      ).toBeGreaterThan(0);
    });

    it('denies support targeting a multi-role account whose highest privilege is support-tier', async () => {
      await createActiveSession(accounts.multirole);
      const sessionsBefore = await activeSessionCount(accounts.multirole.accountId);
      await revokeSessions(accounts.support1, accounts.multirole.accountId).expect(403);
      expect(await activeSessionCount(accounts.multirole.accountId)).toBe(sessionsBefore);
    });
  });

  describe('governor actor reach and boundaries', () => {
    it('permits a governor to revoke sessions of ordinary staff', async () => {
      await revokeSessions(accounts.secadmin, accounts.operations.accountId).expect(201);
    });

    it('permits a governor to revoke sessions of support-tier staff', async () => {
      await revokeSessions(accounts.admin1, accounts.support1.accountId).expect(201);
    });

    it('permits a governor to revoke sessions of another administrator while several admins are active', async () => {
      await revokeSessions(accounts.admin2, accounts.admin1.accountId).expect(201);
    });

    it('denies a governor revoking their own sessions through the admin tool', async () => {
      await revokeSessions(accounts.admin1, accounts.admin1.accountId).expect(403);
      expect(
        await denialEvents('revoke_staff_sessions_denied', accounts.admin1.accountId),
      ).toBeGreaterThan(0);
    });
  });

  describe('step-up authentication on credential-affecting actions', () => {
    it('permits password reset of ordinary staff with correct step-up authentication', async () => {
      const response = await resetPassword(
        accounts.admin1,
        accounts.operations.accountId,
        accounts.admin1.password,
      ).expect(201);
      expect(response.body.temporaryPassword).toBeTruthy();
      expect(response.body.audit?.action).toBe('reset_staff_password');
    });

    it('permits support password reset of ordinary staff with correct step-up authentication', async () => {
      await resetPassword(
        accounts.support1,
        accounts.operations.accountId,
        accounts.support1.password,
      ).expect(201);
    });

    it('denies password reset with a wrong step-up password and mutates nothing', async () => {
      const [before] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.operations.identityId}`;
      await resetPassword(
        accounts.admin1,
        accounts.operations.accountId,
        'definitely-wrong-password',
      ).expect(403);
      const [after] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.operations.identityId}`;
      expect(after?.passwordHash).toBe(before?.passwordHash);
      expect(
        await denialEvents('reset_staff_password_denied', accounts.operations.accountId),
      ).toBeGreaterThan(0);
    });

    it('denies password reset with a wrong step-up MFA code and mutates nothing', async () => {
      const [before] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.operations.identityId}`;
      await request(server)
        .post(`/admin/staff/${accounts.operations.accountId}/password/reset`)
        .set('authorization', `Bearer ${accounts.admin1.token}`)
        .send({
          reason: 'matrix regression test reason',
          stepUpPassword: accounts.admin1.password,
          stepUpMfaCode: '000000',
        })
        .expect(403);
      const [after] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.operations.identityId}`;
      expect(after?.passwordHash).toBe(before?.passwordHash);
      expect(
        await denialEvents('reset_staff_password_denied', accounts.operations.accountId),
      ).toBeGreaterThan(0);
    });

    it('rejects reset requests missing the MFA code at the contract boundary', async () => {
      await request(server)
        .post(`/admin/staff/${accounts.operations.accountId}/password/reset`)
        .set('authorization', `Bearer ${accounts.admin1.token}`)
        .send({
          reason: 'matrix regression test reason',
          stepUpPassword: accounts.admin1.password,
        })
        .expect(400);
    });

    it('rejects password reset without any step-up password at the contract boundary', async () => {
      await resetPassword(accounts.admin1, accounts.operations.accountId).expect(400);
    });

    it('denies support password reset of an administrator even with correct step-up', async () => {
      const [before] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.admin2.identityId}`;
      await resetPassword(
        accounts.support1,
        accounts.admin2.accountId,
        accounts.support1.password,
      ).expect(403);
      const [after] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.admin2.identityId}`;
      expect(after?.passwordHash).toBe(before?.passwordHash);
    });

    it('denies support password reset of multi-role support-tier target', async () => {
      await resetPassword(
        accounts.support1,
        accounts.multirole.accountId,
        accounts.support1.password,
      ).expect(403);
    });

    it('permits MFA reset of ordinary staff with correct step-up and confirmation', async () => {
      const response = await resetMfa(
        accounts.admin1,
        accounts.operations,
        accounts.admin1.password,
      ).expect(201);
      expect(response.body.audit?.action).toBe('reset_staff_mfa');
    });

    it('rejects MFA reset with a mismatched confirmation email', async () => {
      await resetMfa(
        accounts.admin1,
        accounts.operations,
        accounts.admin1.password,
        'wrong-email@example.com',
      ).expect(400);
    });

    it('denies MFA reset with a wrong step-up password', async () => {
      await resetMfa(accounts.admin1, accounts.operations, 'definitely-wrong-password').expect(
        403,
      );
      expect(
        await denialEvents('reset_staff_mfa_denied', accounts.operations.accountId),
      ).toBeGreaterThan(0);
    });

    it('denies support MFA reset of a security administrator with correct step-up', async () => {
      await resetMfa(
        accounts.support1,
        accounts.secadmin,
        accounts.support1.password,
      ).expect(403);
    });
  });

  describe('last active platform administrator lockout protection', () => {
    it('denies every assist action against the last active administrator, even for governors', async () => {
      // Reduce the deployment to a single active administrator.
      await privileged.$executeRaw`
        UPDATE "Account" SET "accountStatusCode" = 'suspended' WHERE id = ${accounts.admin2.accountId}`;
      try {
        await revokeSessions(accounts.secadmin, accounts.admin1.accountId).expect(403);
        await resetPassword(
          accounts.secadmin,
          accounts.admin1.accountId,
          accounts.secadmin.password,
        ).expect(403);
        await resetMfa(accounts.secadmin, accounts.admin1, accounts.secadmin.password).expect(
          403,
        );
        expect(
          await denialEvents('revoke_staff_sessions_denied', accounts.admin1.accountId),
        ).toBeGreaterThan(0);
      } finally {
        await privileged.$executeRaw`
          UPDATE "Account" SET "accountStatusCode" = 'active' WHERE id = ${accounts.admin2.accountId}`;
      }
    });

    it('permits suspending ordinary staff and reactivating them', async () => {
      const target = await createAccount('suspend-target', ['platform_operations']);
      await request(server)
        .post(`/admin/staff/${target.accountId}/status`)
        .set('authorization', `Bearer ${accounts.secadmin.token}`)
        .send({ status: 'suspended', reason: 'positive suspension regression test' })
        .expect(201);
      const [row] = await privileged.$queryRaw<{ status: string }[]>`
        SELECT "accountStatusCode" AS status FROM "Account" WHERE id = ${target.accountId}`;
      expect(row?.status).toBe('suspended');
      await request(server)
        .post(`/admin/staff/${target.accountId}/status`)
        .set('authorization', `Bearer ${accounts.secadmin.token}`)
        .send({ status: 'active', reason: 'positive reactivation regression test' })
        .expect(201);
    });

    it('denies suspending the last active administrator', async () => {
      await privileged.$executeRaw`
        UPDATE "Account" SET "accountStatusCode" = 'suspended' WHERE id = ${accounts.admin2.accountId}`;
      try {
        await request(server)
          .post(`/admin/staff/${accounts.admin1.accountId}/status`)
          .set('authorization', `Bearer ${accounts.secadmin.token}`)
          .send({ status: 'suspended', reason: 'lockout protection regression test' })
          .expect(403);
        const [row] = await privileged.$queryRaw<{ status: string }[]>`
          SELECT "accountStatusCode" AS status FROM "Account" WHERE id = ${accounts.admin1.accountId}`;
        expect(row?.status).toBe('active');
      } finally {
        await privileged.$executeRaw`
          UPDATE "Account" SET "accountStatusCode" = 'active' WHERE id = ${accounts.admin2.accountId}`;
      }
    });

    it('denies removing the admin role from the last active administrator', async () => {
      await privileged.$executeRaw`
        UPDATE "Account" SET "accountStatusCode" = 'suspended' WHERE id = ${accounts.admin2.accountId}`;
      try {
        await request(server)
          .post(`/admin/staff/${accounts.admin1.accountId}/roles`)
          .set('authorization', `Bearer ${accounts.secadmin.token}`)
          .send({
            action: 'remove',
            roleCode: 'platform_admin',
            reason: 'lockout protection regression test',
          })
          .expect(403);
        const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM "AccountRole"
           WHERE "accountId" = ${accounts.admin1.accountId} AND "roleCode" = 'platform_admin'`;
        expect(Number(row?.count)).toBe(1);
      } finally {
        await privileged.$executeRaw`
          UPDATE "Account" SET "accountStatusCode" = 'active' WHERE id = ${accounts.admin2.accountId}`;
      }
    });

    it('permits admin role removal once a second administrator is active', async () => {
      // admin1 and admin2 are both active here; removing admin2's admin role
      // does not lock the platform out. Restore the assignment afterwards.
      await request(server)
        .post(`/admin/staff/${accounts.admin2.accountId}/roles`)
        .set('authorization', `Bearer ${accounts.secadmin.token}`)
        .send({
          action: 'remove',
          roleCode: 'platform_admin',
          reason: 'lockout protection regression test',
        })
        .expect(201);
      await privileged.$executeRaw`
        INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
          (${ulid()}, ${accounts.admin2.accountId}, 'platform_admin', ${accounts.admin2.accountId}, 'stah fixture restore', now())
        ON CONFLICT ("accountId", "roleCode") DO NOTHING`;
    });
  });

  describe('administrator credential recovery restrictions', () => {
    it('denies a security administrator resetting a platform administrator password even with correct step-up', async () => {
      const [before] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.admin2.identityId}`;
      await resetPassword(
        accounts.secadmin,
        accounts.admin2.accountId,
        accounts.secadmin.password,
      ).expect(403);
      const [after] = await privileged.$queryRaw<{ passwordHash: string }[]>`
        SELECT "passwordHash" FROM "PasswordCredential" WHERE "identityId" = ${accounts.admin2.identityId}`;
      expect(after?.passwordHash).toBe(before?.passwordHash);
    });

    it('denies a security administrator resetting a platform administrator MFA even with correct step-up', async () => {
      await resetMfa(accounts.secadmin, accounts.admin2, accounts.secadmin.password).expect(403);
    });

    it('permits a platform administrator resetting another administrator password with correct step-up', async () => {
      const response = await resetPassword(
        accounts.admin1,
        accounts.admin2.accountId,
        accounts.admin1.password,
      ).expect(201);
      expect(response.body.temporaryPassword).toBeTruthy();
    });

    it('permits a security administrator resetting ordinary staff credentials', async () => {
      await resetPassword(
        accounts.secadmin,
        accounts.operations.accountId,
        accounts.secadmin.password,
      ).expect(201);
    });
  });

  describe('administrator role governance', () => {
    function assignRole(
      actor: FixtureAccount,
      targetId: string,
      roleCode: string,
      action: 'add' | 'remove' = 'add',
    ) {
      return request(server)
        .post(`/admin/staff/${targetId}/roles`)
        .set('authorization', `Bearer ${actor.token}`)
        .send({ action, roleCode, reason: 'role governance regression test' });
    }

    it('denies a security administrator granting platform_admin', async () => {
      const denialsBefore = await denialEvents(
        'assign_staff_role_denied',
        accounts.operations.accountId,
      );
      await assignRole(accounts.secadmin, accounts.operations.accountId, 'platform_admin').expect(
        403,
      );
      expect(
        await denialEvents('assign_staff_role_denied', accounts.operations.accountId),
      ).toBe(denialsBefore + 1);
      const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "AccountRole"
         WHERE "accountId" = ${accounts.operations.accountId} AND "roleCode" = 'platform_admin'`;
      expect(Number(row?.count)).toBe(0);
    });

    it('denies a multi-role non-administrator granting platform_admin even when their envelope is wide', async () => {
      // A security administrator who also holds operations and auditor roles
      // covers much of the administrator permission set through combination,
      // but only platform_admin members may create administrators.
      const wide = await createAccount('wide-multi', [
        'platform_security_admin',
        'platform_operations',
        'platform_auditor',
      ]);
      await assignRole(wide, accounts.operations.accountId, 'platform_admin').expect(403);
    });

    it('denies granting a role conferring permissions the actor does not hold', async () => {
      // platform_support carries act:support-tools, which the security
      // administrator envelope does not include.
      await assignRole(accounts.secadmin, accounts.operations.accountId, 'platform_support').expect(
        403,
      );
    });

    it('permits a security administrator granting a role within their own envelope', async () => {
      const target = await createAccount('role-target', ['platform_operations']);
      await assignRole(accounts.secadmin, target.accountId, 'platform_security_admin').expect(201);
      // Cleanup: restore the target to operations-only for isolation.
      await privileged.$executeRaw`
        DELETE FROM "AccountRole" WHERE "accountId" = ${target.accountId} AND "roleCode" = 'platform_security_admin'`;
    });

    it('permits a platform administrator granting platform_admin to another account', async () => {
      const target = await createAccount('admin-candidate', ['platform_operations']);
      await assignRole(accounts.admin1, target.accountId, 'platform_admin').expect(201);
      await privileged.$executeRaw`
        DELETE FROM "AccountRole" WHERE "accountId" = ${target.accountId} AND "roleCode" = 'platform_admin'`;
    });

    it('denies self-modification of privileged role assignments in both directions', async () => {
      await assignRole(accounts.secadmin, accounts.secadmin.accountId, 'platform_admin').expect(
        403,
      );
      await assignRole(
        accounts.secadmin,
        accounts.secadmin.accountId,
        'platform_security_admin',
        'remove',
      ).expect(403);
    });

    it('denies invitations carrying platform_admin for a security administrator and records the attempt', async () => {
      const denialsBefore = await denialEvents(
        'assign_staff_role_denied',
        accounts.secadmin.accountId,
      );
      await request(server)
        .post('/admin/staff')
        .set('authorization', `Bearer ${accounts.secadmin.token}`)
        .send({
          email: 'invitee-escalation@example.com',
          roleCodes: ['platform_admin'],
          reason: 'invitation escalation regression test',
        })
        .expect(403);
      expect(await denialEvents('assign_staff_role_denied', accounts.secadmin.accountId)).toBe(
        denialsBefore + 1,
      );
    });

    it('permits a platform administrator inviting with platform_admin', async () => {
      const email = `invitee-legitimate-${Date.now()}@example.com`;
      await request(server)
        .post('/admin/staff')
        .set('authorization', `Bearer ${accounts.admin1.token}`)
        .send({
          email,
          roleCodes: ['platform_admin'],
          reason: 'legitimate admin invitation regression test',
        })
        .expect(201);
      // The invited administrator must not inflate the active-administrator
      // population for the concurrency invariant tests.
      await privileged.$executeRaw`
        UPDATE "Account" SET "accountStatusCode" = 'suspended'
         WHERE "identityId" IN (SELECT id FROM "Identity" WHERE email = ${email})`;
    });
  });

  describe('immediate session revocation enforcement', () => {
    /** Inserts a real session row and mints an access token bound to it. */
    async function boundTokenFor(fixture: FixtureAccount, key: string): Promise<string> {
      const family = ulid().slice(0, 26);
      await privileged.$executeRaw`
        INSERT INTO "Session" (id, "identityId", "accountId", "scopeCode", "tenantId", "tokenFamily", "expiresAt") VALUES
          (${ulid().slice(0, 26)}, ${fixture.identityId}, ${fixture.accountId}, 'platform', NULL,
           ${family}, ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)})`;
      const tokens = new TokenService();
      return tokens.generateAccessToken({
        identityId: fixture.identityId,
        accountId: fixture.accountId,
        scope: 'platform',
        tokenFamily: family,
      });
    }

    it('accepts a platform token whose bound session is active', async () => {
      const token = await boundTokenFor(accounts.operations, 'active');
      const response = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
    });

    it('rejects the access token immediately after administrative session revocation', async () => {
      const victim = await createAccount('revokee', ['platform_operations']);
      const token = await boundTokenFor(victim, 'victim');
      const before = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${token}`);
      expect(before.status).toBe(200);

      await revokeSessions(accounts.admin1, victim.accountId).expect(201);

      const after = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${token}`);
      expect(after.status).toBe(401);
    });

    it('rejects the access token immediately after an administrative password reset', async () => {
      const victim = await createAccount('reset-victim', ['platform_operations']);
      const token = await boundTokenFor(victim, 'reset-victim');
      await resetPassword(accounts.admin1, victim.accountId, accounts.admin1.password).expect(201);
      const after = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${token}`);
      expect(after.status).toBe(401);
    });

    it('keeps rotation-revoked access tokens valid for chain continuity', async () => {
      const fixture = await createAccount('rotated', ['platform_operations']);
      const family = ulid().slice(0, 26);
      const sessionId = ulid().slice(0, 26);
      await privileged.$executeRaw`
        INSERT INTO "Session" (id, "identityId", "accountId", "scopeCode", "tenantId", "tokenFamily", "expiresAt", "revokedAt", "revokedReasonCode") VALUES
          (${sessionId}, ${fixture.identityId}, ${fixture.accountId}, 'platform', NULL,
           ${family}, ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}, now(), 'token_rotation')`;
      const tokens = new TokenService();
      const token = await tokens.generateAccessToken({
        identityId: fixture.identityId,
        accountId: fixture.accountId,
        scope: 'platform',
        tokenFamily: family,
      });
      const response = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
    });

    it('rejects logout-revoked sessions immediately', async () => {
      const fixture = await createAccount('logged-out', ['platform_operations']);
      const family = ulid().slice(0, 26);
      await privileged.$executeRaw`
        INSERT INTO "Session" (id, "identityId", "accountId", "scopeCode", "tenantId", "tokenFamily", "expiresAt", "revokedAt", "revokedReasonCode") VALUES
          (${ulid().slice(0, 26)}, ${fixture.identityId}, ${fixture.accountId}, 'platform', NULL,
           ${family}, ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}, now(), 'logout')`;
      const tokens = new TokenService();
      const token = await tokens.generateAccessToken({
        identityId: fixture.identityId,
        accountId: fixture.accountId,
        scope: 'platform',
        tokenFamily: family,
      });
      const response = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
    });

    it('does not affect family-less legacy tokens within their own expiry', async () => {
      const response = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${accounts.operations.token}`);
      expect(response.status).toBe(200);
    });
  });

  describe('transactional authorization under concurrency', () => {

    it('serializes concurrent admin-role removals so the last administrator always remains', async () => {
      // admin1 and admin2 are the only active administrators. Concurrently
      // removing the admin role from both must succeed at most once.
      const [first, second] = await Promise.all([
        request(server)
          .post(`/admin/staff/${accounts.admin1.accountId}/roles`)
          .set('authorization', `Bearer ${accounts.secadmin.token}`)
          .send({
            action: 'remove',
            roleCode: 'platform_admin',
            reason: 'concurrency invariant regression test',
          }),
        request(server)
          .post(`/admin/staff/${accounts.admin2.accountId}/roles`)
          .set('authorization', `Bearer ${accounts.secadmin.token}`)
          .send({
            action: 'remove',
            roleCode: 'platform_admin',
            reason: 'concurrency invariant regression test',
          }),
      ]);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([201, 403]);
      const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "Account" a
         WHERE a."scopeCode" = 'platform' AND a."accountStatusCode" = 'active'
           AND EXISTS (SELECT 1 FROM "AccountRole" ar WHERE ar."accountId" = a.id AND ar."roleCode" = 'platform_admin')`;
      expect(Number(row?.count)).toBe(1);
      // Restore both assignments for subsequent tests.
      for (const account of [accounts.admin1, accounts.admin2]) {
        await privileged.$executeRaw`
          INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
            (${ulid()}, ${account.accountId}, 'platform_admin', ${account.accountId}, 'stah fixture restore', now())
          ON CONFLICT ("accountId", "roleCode") DO NOTHING`;
      }
    });

    it('serializes concurrent suspensions so the last administrator always remains', async () => {
      const [first, second] = await Promise.all([
        request(server)
          .post(`/admin/staff/${accounts.admin1.accountId}/status`)
          .set('authorization', `Bearer ${accounts.secadmin.token}`)
          .send({ status: 'suspended', reason: 'concurrency invariant regression test' }),
        request(server)
          .post(`/admin/staff/${accounts.admin2.accountId}/status`)
          .set('authorization', `Bearer ${accounts.secadmin.token}`)
          .send({ status: 'suspended', reason: 'concurrency invariant regression test' }),
      ]);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([201, 403]);
      const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "Account" a
         WHERE a."scopeCode" = 'platform' AND a."accountStatusCode" = 'active'
           AND EXISTS (SELECT 1 FROM "AccountRole" ar WHERE ar."accountId" = a.id AND ar."roleCode" = 'platform_admin')`;
      expect(Number(row?.count)).toBe(1);
      // Restore both administrators to active for subsequent tests.
      for (const account of [accounts.admin1, accounts.admin2]) {
        await privileged.$executeRaw`
          UPDATE "Account" SET "accountStatusCode" = 'active' WHERE id = ${account.accountId}`;
      }
    });
  });

  describe('denial security records', () => {
    it('records denial causes without any secret material', async () => {
      const rows = await privileged.$queryRaw<{ action: string; reason: string }[]>`
        SELECT action, reason FROM staff_governance_events
         WHERE action IN ('revoke_staff_sessions_denied', 'reset_staff_password_denied', 'reset_staff_mfa_denied')`;
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.action).toMatch(/_denied$/);
        expect(row.reason).toContain('denied:');
        // No password, hash, or token material may appear in any record.
        expect(row.reason).not.toContain('$argon2');
        expect(row.reason).not.toContain(accounts.admin1.password);
        expect(row.reason).not.toContain(accounts.support1.password);
      }
    });
  });
});
