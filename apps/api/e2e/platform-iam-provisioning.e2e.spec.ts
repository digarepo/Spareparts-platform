import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHmac } from 'node:crypto';
import pg from 'pg';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * Platform IAM provisioning regression suite.
 *
 * Proves the canonical ops/platform-staff-roles.sql file end to end:
 *
 *   1. the real file, applied verbatim, produces exactly the reviewed
 *      26-permission catalog and 79-grant matrix (exact code-set equality
 *      per role, both directions — count-only checks cannot catch a wrong
 *      code at a right count);
 *   2. re-application is idempotent and unexpected platform-scoped grants
 *      are preserved and reported;
 *   3. cross-scope platform-role grants and incompatible permission action
 *      classifications fail the provisioning transaction;
 *   4. the real bootstrap tool, invitation acceptance, login, TOTP MFA
 *      enrollment and challenge verification, and /auth/validate effective
 *      permission resolution all work against the provisioned matrix;
 *   5. positive authorization for platform_admin and negative
 *      authorization for every restricted staff role on the staff
 *      governance surface.
 *
 * The matrix below is the independent test-side expectation. It must match
 * docs/architecture/staff-identity-and-access.md section 7; a deliberate
 * taxonomy change updates both.
 */

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const sqlPath = fileURLToPath(
  new URL('../../../packages/db/ops/platform-staff-roles.sql', import.meta.url),
);
const bootstrapPath = fileURLToPath(
  new URL('../../../tooling/bootstrap-platform-admin.mjs', import.meta.url),
);

const CANONICAL_CATALOG = [
  'view:dashboard',
  'view:tenants',
  'act:tenants',
  'view:staff',
  'act:staff',
  'view:roles',
  'view:audit',
  'act:audit',
  'view:policies',
  'act:policies',
  'view:payments',
  'view:payment-events',
  'view:payment-event-detail',
  'view:search-governance',
  'act:search-governance',
  'view:system-health',
  'view:order-event-operations',
  'act:order-event-replay',
  'view:fulfillment',
  'view:fitment-reference',
  'act:fitment-reference',
  'view:catalog-reference',
  'act:catalog-reference',
  'view:profile',
  'act:profile',
  'act:support-tools',
].sort();

const CANONICAL_MATRIX: Record<string, string[]> = {
  platform_admin: [...CANONICAL_CATALOG],
  platform_auditor: [
    'view:dashboard',
    'view:tenants',
    'view:staff',
    'view:roles',
    'view:audit',
    'view:policies',
    'view:payments',
    'view:payment-events',
    'view:payment-event-detail',
    'view:search-governance',
    'view:system-health',
    'view:order-event-operations',
    'view:fulfillment',
    'act:audit',
    'view:fitment-reference',
    'view:catalog-reference',
    'view:profile',
    'act:profile',
  ].sort(),
  platform_support: [
    'view:dashboard',
    'view:tenants',
    'view:staff',
    'view:payments',
    'view:payment-events',
    'view:system-health',
    'view:order-event-operations',
    'view:fulfillment',
    'act:support-tools',
    'view:profile',
    'act:profile',
  ].sort(),
  platform_operations: [
    'view:dashboard',
    'view:tenants',
    'view:staff',
    'view:policies',
    'view:search-governance',
    'view:system-health',
    'view:order-event-operations',
    'act:order-event-replay',
    'act:tenants',
    'act:search-governance',
    'view:fitment-reference',
    'act:fitment-reference',
    'view:catalog-reference',
    'act:catalog-reference',
    'view:profile',
    'act:profile',
  ].sort(),
  platform_security_admin: [
    'view:dashboard',
    'view:staff',
    'view:roles',
    'view:audit',
    'act:staff',
    'act:audit',
    'view:profile',
    'act:profile',
  ].sort(),
};

/** RFC 6238 TOTP client implementation for driving the real MFA endpoints. */
function base32Decode(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secret.replace(/=+$/, '').toUpperCase();
  let value = 0;
  let bits = 0;
  const output: number[] = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index === -1) throw new Error('invalid base32 secret');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function totpCode(secret: string, at: Date = new Date()): string {
  const key = base32Decode(secret);
  const counter = Math.floor(at.getTime() / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', key).update(buffer).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const code =
    ((digest[offset]! & 0x7f) << 24) |
    (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) |
    digest[offset + 3]!;
  return String(code % 1_000_000).padStart(6, '0');
}

async function applyProvisioningFile(client: pg.Client): Promise<string[]> {
  const notices: string[] = [];
  const onNotice = (notice: pg.NoticeMessage) => {
    if (notice.message) notices.push(notice.message);
  };
  client.on('notice', onNotice);
  try {
    await client.query(readFileSync(sqlPath, 'utf8'));
  } catch (error) {
    // The file runs inside an explicit BEGIN block. When a fail-closed DO
    // block raises, the remaining statements of the multi-statement simple
    // query — including COMMIT — are skipped, leaving the connection inside
    // the aborted transaction. Roll back so the connection stays usable;
    // this mirrors exactly what psql does interactively after an error.
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.off('notice', onNotice);
  }
  return notices;
}

describe('Platform IAM provisioning regression', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;
  let pgAdmin: pg.Client;
  let adminDatabaseUrl: string;

  const adminEmail = 'iam-bootstrap-admin@example.com';
  const adminPassword = 'b00tstrap-admin-password';
  let adminAccessToken = '';
  let adminAccountId = '';
  let mfaSecret = '';

  const restrictedAccounts: Record<
    string,
    { identityId: string; accountId: string; token: string }
  > = {};
  let targetStaffAccountId = '';

  beforeAll(async () => {
    adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL || '';
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();
    pgAdmin = new pg.Client({ connectionString: adminDatabaseUrl });
    await pgAdmin.connect();

    // Apply the canonical file verbatim before any platform account exists:
    // the bootstrap tool refuses to run otherwise, and the matrix assertions
    // below exercise the real artifact rather than a copied fixture.
    await applyProvisioningFile(pgAdmin);

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await pgAdmin?.end().catch(() => undefined);
    await privileged?.$disconnect();
  });

  describe('canonical catalog and matrix', () => {
    it('produces exactly the 26-code platform permission catalog', async () => {
      const rows = await privileged.$queryRaw<{ code: string }[]>`
        SELECT code FROM "Permission" WHERE "scopeCode" = 'platform' ORDER BY code`;
      expect(rows.map((row) => code_of(row))).toEqual(CANONICAL_CATALOG);
    });

    it('classifies every catalog permission with the canonical action', async () => {
      const rows = await privileged.$queryRaw<{ code: string; action: string }[]>`
        SELECT code, action FROM "Permission" WHERE "scopeCode" = 'platform'`;
      for (const row of rows) {
        const expected = row.code.startsWith('view:') ? 'view' : 'act';
        expect(row.action, `action mismatch for ${row.code}`).toBe(expected);
      }
    });

    it.each(Object.keys(CANONICAL_MATRIX))(
      'grants %s exactly its canonical permission-code set',
      async (roleCode) => {
        const rows = await privileged.$queryRaw<{ permissionCode: string }[]>`
          SELECT "permissionCode" FROM "RolePermission"
           WHERE "roleCode" = ${roleCode} AND "permissionScopeCode" = 'platform'
           ORDER BY "permissionCode"`;
        expect(rows.map((row) => row.permissionCode)).toEqual(CANONICAL_MATRIX[roleCode]);
      },
    );

    it('establishes exactly 79 unique grants across the five roles', async () => {
      const [row] = await privileged.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "RolePermission" rp
         WHERE rp."roleCode" IN
           ('platform_admin','platform_auditor','platform_support','platform_operations','platform_security_admin')`;
      expect(Number(row?.count)).toBe(79);
    });

    it('is idempotent on re-application and reports no unexpected grants in a clean state', async () => {
      const notices = await applyProvisioningFile(pgAdmin);
      expect(notices.filter((n) => n.includes('unexpected platform-role grants'))).toEqual([]);
      const rows = await privileged.$queryRaw<{ permissionCode: string }[]>`
        SELECT "permissionCode" FROM "RolePermission"
         WHERE "roleCode" = 'platform_admin' AND "permissionScopeCode" = 'platform'
         ORDER BY "permissionCode"`;
      expect(rows.map((row) => row.permissionCode)).toEqual(CANONICAL_MATRIX.platform_admin);
    });

    it('preserves and explicitly reports unexpected platform-scoped grants', async () => {
      const probeId = ulid();
      await privileged.$executeRaw`
        INSERT INTO "Permission" (code, "scopeCode", action, "createdAt", "updatedAt") VALUES
          ('act:regression-probe', 'platform', 'act', now(), now())`;
      await privileged.$executeRaw`
        INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
          (${probeId}, 'platform_support', 'act:regression-probe', 'platform', 'regression probe')`;
      try {
        const notices = await applyProvisioningFile(pgAdmin);
        const warning = notices.find((n) => n.includes('unexpected platform-role grants'));
        expect(warning).toBeTruthy();
        expect(warning).toContain('platform_support -> act:regression-probe');
        const [grant] = await privileged.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM "RolePermission" WHERE id = ${probeId}`;
        expect(Number(grant?.count)).toBe(1);
      } finally {
        await privileged.$executeRaw`DELETE FROM "RolePermission" WHERE id = ${probeId}`;
        await privileged.$executeRaw`
          DELETE FROM "Permission" WHERE code = 'act:regression-probe' AND "scopeCode" = 'platform'`;
      }
    });

    it('fails the transaction on cross-scope platform-role grants and preserves the offending row', async () => {
      const probeId = ulid();
      await privileged.$executeRaw`
        INSERT INTO "Permission" (code, "scopeCode", action, "createdAt", "updatedAt") VALUES
          ('view:staff', 'tenant', 'view', now(), now())
        ON CONFLICT (code, "scopeCode") DO NOTHING`;
      await privileged.$executeRaw`
        INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
          (${probeId}, 'platform_support', 'view:staff', 'tenant', 'regression probe')`;
      try {
        await expect(applyProvisioningFile(pgAdmin)).rejects.toThrow(
          /cross-scope platform-role grants found: .*platform_support -> view:staff \[scope=tenant\]/,
        );
        const [grant] = await privileged.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) AS count FROM "RolePermission" WHERE id = ${probeId}`;
        expect(Number(grant?.count)).toBe(1);
      } finally {
        await privileged.$executeRaw`DELETE FROM "RolePermission" WHERE id = ${probeId}`;
        await privileged.$executeRaw`
          DELETE FROM "Permission" WHERE code = 'view:staff' AND "scopeCode" = 'tenant'`;
      }
    });

    it('fails the transaction on incompatible permission action classifications', async () => {
      await privileged.$executeRaw`
        UPDATE "Permission" SET action = 'act' WHERE code = 'view:roles' AND "scopeCode" = 'platform'`;
      try {
        await expect(applyProvisioningFile(pgAdmin)).rejects.toThrow(
          /incompatible action classifications: .*view:roles \[action=act, canonical=view\]/,
        );
      } finally {
        await privileged.$executeRaw`
          UPDATE "Permission" SET action = 'view' WHERE code = 'view:roles' AND "scopeCode" = 'platform'`;
        // Restore the clean state for subsequent suites: re-apply once so any
        // rollback side effects of the failed transaction are re-established.
        await applyProvisioningFile(pgAdmin);
      }
    });
  });

  describe('real bootstrap, invitation, MFA, and session lifecycle', () => {
    it('runs the canonical bootstrap tool and issues exactly one invitation', async () => {
      const output = execFileSync('node', [bootstrapPath], {
        cwd: repoRoot,
        env: {
          ...process.env,
          BOOTSTRAP_DATABASE_URL: adminDatabaseUrl,
          BOOTSTRAP_PLATFORM_EMAIL: adminEmail,
          PLATFORM_ADMIN_URL: 'https://admin.example.test',
          BOOTSTRAP_CONFIRM: 'BOOTSTRAP_PLATFORM_ADMIN',
        },
        encoding: 'utf8',
      });
      expect(output).toContain('platform administrator bootstrap created');
      const inviteUrl = output.match(/^inviteUrl=(\S+)$/m)?.[1];
      expect(inviteUrl).toBeTruthy();
      const token = new URL(inviteUrl!).searchParams.get('token');
      expect(token).toBeTruthy();
      adminAccountId = output.match(/^accountId=(\S+)$/m)?.[1] ?? '';
      expect(adminAccountId).toBeTruthy();

      const acceptance = await request(server)
        .post('/auth/invite/accept')
        .send({ token, password: adminPassword })
        .expect(200);
      expect(acceptance.body).toBeTruthy();

      // Single use: a second acceptance with the same token fails closed.
      await request(server)
        .post('/auth/invite/accept')
        .send({ token, password: adminPassword })
        .expect(401);
    });

    it('refuses a second bootstrap while any platform account exists', async () => {
      let failed = false;
      try {
        execFileSync('node', [bootstrapPath], {
          cwd: repoRoot,
          env: {
            ...process.env,
            BOOTSTRAP_DATABASE_URL: adminDatabaseUrl,
            BOOTSTRAP_PLATFORM_EMAIL: 'iam-second-bootstrap@example.com',
            PLATFORM_ADMIN_URL: 'https://admin.example.test',
            BOOTSTRAP_CONFIRM: 'BOOTSTRAP_PLATFORM_ADMIN',
          },
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
    });

    it('logs the administrator in and reports exact effective permissions through /auth/validate', async () => {
      const login = await request(server)
        .post('/auth/login')
        .send({ email: adminEmail, password: adminPassword, scopeCode: 'platform' })
        .expect(200);
      expect(login.body.mfaRequired).toBeFalsy();
      adminAccessToken = login.body.accessToken;
      expect(adminAccessToken).toBeTruthy();

      const validation = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${adminAccessToken}`)
        .expect(200);
      expect(validation.body.valid).toBe(true);
      expect(validation.body.user.roles).toEqual(['platform_admin']);
      expect([...validation.body.user.permissions].sort()).toEqual(CANONICAL_CATALOG);
      // The administrator holds act:* permissions without MFA: enrollment is mandatory.
      expect(validation.body.user.mustEnrollMfa).toBe(true);
    });

    it('enrolls TOTP MFA through the self-service lifecycle', async () => {
      const start = await request(server)
        .post('/admin/profile/mfa/start')
        .set('authorization', `Bearer ${adminAccessToken}`)
        .expect(200);
      mfaSecret = start.body.secret;
      expect(mfaSecret).toBeTruthy();
      expect(start.body.otpauthUri).toContain('otpauth://totp/');

      const confirm = await request(server)
        .post('/admin/profile/mfa/confirm')
        .set('authorization', `Bearer ${adminAccessToken}`)
        .send({ code: totpCode(mfaSecret) })
        .expect(200);
      expect(confirm.body.recoveryCodes?.length).toBeGreaterThan(0);
    });

    it('defers login behind the MFA challenge and verifies the TOTP code', async () => {
      const login = await request(server)
        .post('/auth/login')
        .send({ email: adminEmail, password: adminPassword, scopeCode: 'platform' })
        .expect(200);
      expect(login.body.mfaRequired).toBe(true);
      expect(login.body.mfaTicket).toBeTruthy();

      // A wrong code never mints a session.
      await request(server)
        .post('/auth/mfa/verify')
        .send({ mfaTicket: login.body.mfaTicket, code: '000000' })
        .expect(401);

      const verified = await request(server)
        .post('/auth/mfa/verify')
        .send({ mfaTicket: login.body.mfaTicket, code: totpCode(mfaSecret) })
        .expect(200);
      expect(verified.body.accessToken).toBeTruthy();
      adminAccessToken = verified.body.accessToken;

      const validation = await request(server)
        .get('/auth/validate')
        .set('authorization', `Bearer ${adminAccessToken}`)
        .expect(200);
      expect(validation.body.user.mustEnrollMfa).toBe(false);
      expect([...validation.body.user.permissions].sort()).toEqual(CANONICAL_CATALOG);
    });
  });

  describe('positive platform administrator authorization', () => {
    it('lists the staff directory with view:staff', async () => {
      const response = await request(server)
        .get('/admin/staff')
        .set('authorization', `Bearer ${adminAccessToken}`)
        .expect(200);
      expect(response.body).toBeTruthy();
    });

    it('invites a staff account with act:staff', async () => {
      const response = await request(server)
        .post('/admin/staff')
        .set('authorization', `Bearer ${adminAccessToken}`)
        .send({
          email: 'iam-invited-staff@example.com',
          roleCodes: ['platform_support'],
          reason: 'regression invitation positive test',
        })
        .expect(201);
      expect(response.body.inviteToken).toBeTruthy();
      expect(response.body.audit?.correlationId).toBeTruthy();
    });
  });

  describe('negative authorization for restricted staff roles', () => {
    // Restricted-role fixtures are created here, not in the top-level
    // beforeAll: the bootstrap tool correctly refuses to run while any
    // platform account exists, and this describe executes after the real
    // bootstrap lifecycle suite above.
    beforeAll(async () => {
      const tokens = new TokenService();
      for (const roleCode of [
        'platform_auditor',
        'platform_support',
        'platform_operations',
        'platform_security_admin',
      ]) {
        const identityId = ulid();
        const accountId = ulid();
        await privileged.$executeRaw`
          INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
            (${identityId}, ${`iam-${roleCode}@example.com`}, 'active', now(), now())`;
        await privileged.$executeRaw`
          INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
            (${accountId}, ${identityId}, 'platform', null, 'active', now(), now())`;
        await privileged.$executeRaw`
          INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
            (${ulid()}, ${accountId}, ${roleCode}, ${accountId}, 'iam regression fixture', now())`;
        restrictedAccounts[roleCode] = {
          identityId,
          accountId,
          token: await tokens.generateAccessToken({ identityId, accountId, scope: 'platform' }),
        };
      }

      // A fixture staff account acting as the target of support-assist actions.
      // The target must not hold act:staff or act:support-tools: the assist
      // matrix denies support actors against privileged staff.
      const targetIdentity = ulid();
      targetStaffAccountId = ulid();
      await privileged.$executeRaw`
        INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
          (${targetIdentity}, 'iam-assist-target@example.com', 'active', now(), now())`;
      await privileged.$executeRaw`
        INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
          (${targetStaffAccountId}, ${targetIdentity}, 'platform', null, 'active', now(), now())`;
      await privileged.$executeRaw`
        INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
          (${ulid()}, ${targetStaffAccountId}, 'platform_auditor', ${targetStaffAccountId}, 'iam regression fixture', now())`;
    });

    it('denies platform_support the act:staff invitation boundary', async () => {
      await request(server)
        .post('/admin/staff')
        .set('authorization', `Bearer ${restrictedAccounts.platform_support.token}`)
        .send({
          email: 'iam-should-not-exist@example.com',
          roleCodes: ['platform_support'],
          reason: 'negative authorization regression test',
        })
        .expect(403);
      const rows = await privileged.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "Identity" WHERE email = 'iam-should-not-exist@example.com'`;
      expect(Number(rows[0]?.count)).toBe(0);
    });

    it('denies platform_auditor and platform_operations the act:staff invitation boundary', async () => {
      for (const roleCode of ['platform_auditor', 'platform_operations']) {
        await request(server)
          .post('/admin/staff')
          .set('authorization', `Bearer ${restrictedAccounts[roleCode].token}`)
          .send({
            email: `iam-denied-${roleCode}@example.com`,
            roleCodes: ['platform_support'],
            reason: 'negative authorization regression test',
          })
          .expect(403);
      }
    });

    it('denies platform_auditor the support-assist session revocation boundary', async () => {
      await request(server)
        .post(`/admin/staff/${targetStaffAccountId}/sessions/revoke`)
        .set('authorization', `Bearer ${restrictedAccounts.platform_auditor.token}`)
        .send({ reason: 'negative authorization regression test' })
        .expect(403);
    });

    it('permits platform_support the bounded assist action and records a governance event', async () => {
      const response = await request(server)
        .post(`/admin/staff/${targetStaffAccountId}/sessions/revoke`)
        .set('authorization', `Bearer ${restrictedAccounts.platform_support.token}`)
        .send({ reason: 'support assist positive regression test' })
        .expect(201);
      expect(response.body.audit?.action).toBe('revoke_staff_sessions');
      const events = await privileged.$queryRaw<{ action: string }[]>`
        SELECT action FROM staff_governance_events
         WHERE account_id = ${targetStaffAccountId} AND action = 'revoke_staff_sessions'`;
      expect(events.length).toBeGreaterThan(0);
    });

    it('reports exact effective permissions for restricted roles through /auth/validate', async () => {
      for (const roleCode of Object.keys(restrictedAccounts)) {
        const validation = await request(server)
          .get('/auth/validate')
          .set('authorization', `Bearer ${restrictedAccounts[roleCode].token}`)
          .expect(200);
        expect(validation.body.user.roles).toEqual([roleCode]);
        expect([...validation.body.user.permissions].sort()).toEqual(CANONICAL_MATRIX[roleCode]);
      }
    });
  });
});

function code_of(row: { code: string }): string {
  return row.code;
}
