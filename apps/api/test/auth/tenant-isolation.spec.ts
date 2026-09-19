/**
 * Real tenant-isolation tests — database-level RLS enforcement.
 *
 * Unlike the previous mock-based spec (which extended a `globalThis.prisma`
 * mock and proved nothing about the database), this suite runs against the
 * real PostgreSQL test database as the restricted `test_spareparts` role
 * (no SUPERUSER, no BYPASSRLS). Fixtures are seeded through a privileged
 * migration-role connection; every assertion then goes through the extended
 * application client so RLS policies are the actual enforcement layer.
 */
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthContextManager, AuthContext } from '../../src/prisma/auth-context.extension';

// Capture the privileged dev URL (sourced from .env) BEFORE overriding it —
// the seed connection uses the migration role's credentials on the test DB.
const DEV_URL = process.env.DATABASE_URL;

// The application's client must use the restricted application role.
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';
process.env.DATABASE_URL = TEST_URL;

// Seed/migration role — privileged, bypasses RLS, used ONLY to arrange
// fixtures. Same credentials as the dev URL, pointed at the test database.
const SEED_URL =
  process.env.SEED_DATABASE_URL ||
  (DEV_URL
    ? DEV_URL.replace(/\/[^/?]+(\?.*)?$/, `/${new URL(TEST_URL).pathname.slice(1)}`)
    : TEST_URL);

const RUN = `rls${Date.now().toString(36)}`;
const TENANT_A = `tenant-a-${RUN}`;
const TENANT_B = `tenant-b-${RUN}`;
const ACCOUNT_A = `acct-a-${RUN}`;
const ACCOUNT_B = `acct-b-${RUN}`;
const IDENTITY_A = `idn-a-${RUN}`;
const IDENTITY_B = `idn-b-${RUN}`;

const tenantContext = (tenantId: string, accountId: string): AuthContext => ({
  scope: 'tenant',
  tenantId,
  accountId,
  identityId: accountId.replace('acct', 'idn'),
});

describe('Tenant isolation (real RLS, restricted role)', () => {
  let prisma: PrismaService;
  let seed: PrismaClient;

  beforeAll(async () => {
    // Arrange fixtures as the privileged migration role.
    seed = new PrismaClient({ datasources: { db: { url: SEED_URL } } });
    await seed.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt")
      VALUES (${IDENTITY_A}, ${IDENTITY_A + '@example.com'}, 'active', now(), now()),
             (${IDENTITY_B}, ${IDENTITY_B + '@example.com'}, 'active', now(), now())`;
    await seed.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt")
      VALUES (${ACCOUNT_A}, ${IDENTITY_A}, 'tenant', ${TENANT_A}, 'active', now(), now()),
             (${ACCOUNT_B}, ${IDENTITY_B}, 'tenant', ${TENANT_B}, 'active', now(), now())`;

    prisma = new PrismaService();
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
    await seed.$executeRaw`DELETE FROM "Account" WHERE id IN (${ACCOUNT_A}, ${ACCOUNT_B})`;
    await seed.$executeRaw`DELETE FROM "Identity" WHERE id IN (${IDENTITY_A}, ${IDENTITY_B})`;
    await seed.$disconnect();
  });

  it('tenant A sees only tenant A accounts', async () => {
    const rows = await AuthContextManager.withContext(tenantContext(TENANT_A, ACCOUNT_A), () =>
      prisma.db.account.findMany(),
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(ACCOUNT_A);
    expect(ids).not.toContain(ACCOUNT_B);
  });

  it('tenant B sees only tenant B accounts — no cross-tenant visibility', async () => {
    const rows = await AuthContextManager.withContext(tenantContext(TENANT_B, ACCOUNT_B), () =>
      prisma.db.account.findMany(),
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(ACCOUNT_B);
    expect(ids).not.toContain(ACCOUNT_A);
  });

  it('a tenant actor cannot read a specific account from another tenant', async () => {
    const row = await AuthContextManager.withContext(tenantContext(TENANT_A, ACCOUNT_A), () =>
      prisma.db.account.findUnique({ where: { id: ACCOUNT_B } }),
    );
    expect(row).toBeNull();
  });

  it('a tenant actor cannot mutate another tenant\'s account', async () => {
    await expect(
      AuthContextManager.withContext(tenantContext(TENANT_A, ACCOUNT_A), () =>
        prisma.db.account.update({
          where: { id: ACCOUNT_B },
          data: { accountStatusCode: 'suspended' },
        }),
      ),
    ).rejects.toBeTruthy();

    // Verify no mutation happened (via the privileged seed connection).
    const unchanged = await seed.account.findUnique({ where: { id: ACCOUNT_B } });
    expect(unchanged?.accountStatusCode).toBe('active');
  });

  it('a tenant actor cannot insert an account into another tenant', async () => {
    await expect(
      AuthContextManager.withContext(tenantContext(TENANT_A, ACCOUNT_A), () =>
        prisma.db.account.create({
          data: {
            id: `forged-${RUN}`,
            identityId: IDENTITY_A,
            scopeCode: 'tenant',
            tenantId: TENANT_B,
            accountStatusCode: 'active',
          },
        }),
      ),
    ).rejects.toBeTruthy();
  });

  it('denies all access without an auth context (fail-closed)', async () => {
    await expect(prisma.db.account.findMany()).rejects.toSatisfy(
      (e) => (e as { meta?: { reason?: string } }).meta?.reason === 'AUTH_CONTEXT_REQUIRED',
    );
  });
});
