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
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AuthContextManager,
  AuthContext,
  withAuthContext,
} from '../../src/prisma/auth-context.extension';
import { withRlsTransaction } from '@spareparts/db/rls/transaction';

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
    seed = createPrismaClient(SEED_URL);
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

  it("a tenant actor cannot mutate another tenant's account", async () => {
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

  it('isolates concurrent tenants and rollback state on one reused pg connection', async () => {
    const url = new URL(TEST_URL);
    url.searchParams.set('connection_limit', '1');
    const raw = createPrismaClient(url.toString());
    const scoped = withAuthContext(raw);
    const where = { id: { in: [ACCOUNT_A, ACCOUNT_B] } };
    try {
      const [before] = await raw.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      const results = await Promise.all(
        Array.from({ length: 16 }, (_, index) => {
          const isA = index % 2 === 0;
          return AuthContextManager.withContext(
            tenantContext(isA ? TENANT_A : TENANT_B, isA ? ACCOUNT_A : ACCOUNT_B),
            () => scoped.account.findMany({ where }),
          );
        }),
      );
      results.forEach((rows, index) => {
        expect(rows.map((row) => row.id)).toEqual([index % 2 === 0 ? ACCOUNT_A : ACCOUNT_B]);
      });
      await expect(
        withRlsTransaction(raw, { actorKind: 'tenant', tenantId: TENANT_A }, async (tx) => {
          expect((await tx.account.findMany({ where })).map((row) => row.id)).toEqual([ACCOUNT_A]);
          throw new Error('ROLLBACK_ISOLATION_PROBE');
        }),
      ).rejects.toThrow('ROLLBACK_ISOLATION_PROBE');
      const [after] = await raw.$queryRaw<{ pid: number; actor: string; tenant: string }[]>`
        SELECT pg_backend_pid() AS pid,
               coalesce(current_setting('app.actor_kind', true), '') AS actor,
               coalesce(current_setting('app.tenant_id', true), '') AS tenant`;
      expect(after).toEqual({ pid: before.pid, actor: '', tenant: '' });
      expect(await raw.account.findMany({ where })).toEqual([]);
    } finally {
      await raw.$disconnect();
    }
  });

  it('rejects an interactive transaction invoked without an auth context', async () => {
    await expect(
      prisma.db.$transaction(async (tx) => tx.account.findMany()),
    ).rejects.toThrow('interactive transaction requires an established authentication context');
  });

  it('binds tenant variables inside an interactive transaction and isolates concurrent tenants', async () => {
    const where = { id: { in: [ACCOUNT_A, ACCOUNT_B] } };
    const run = (tenantId: string, accountId: string) =>
      AuthContextManager.withContext(tenantContext(tenantId, accountId), () =>
        prisma.db.$transaction(async (tx) => {
          const vars = await tx.$queryRaw<
            Array<{ actor: string; tenant: string; account: string }>
          >`SELECT
              coalesce(current_setting('app.actor_kind', true), '') AS actor,
              coalesce(current_setting('app.tenant_id', true), '') AS tenant,
              coalesce(current_setting('app.account_id', true), '') AS account`;
          const rows = await tx.account.findMany({ where });
          return { vars: vars[0], ids: rows.map((row) => row.id) };
        }),
      );
    const [a, b] = await Promise.all([
      run(TENANT_A, ACCOUNT_A),
      run(TENANT_B, ACCOUNT_B),
    ]);
    expect(a.vars).toEqual({ actor: 'tenant', tenant: TENANT_A, account: ACCOUNT_A });
    expect(a.ids).toEqual([ACCOUNT_A]);
    expect(b.vars).toEqual({ actor: 'tenant', tenant: TENANT_B, account: ACCOUNT_B });
    expect(b.ids).toEqual([ACCOUNT_B]);
  });

  it('rolls back writes atomically when an interactive transaction fails mid-callback', async () => {
    // Atomicity is the reason interactive transactions bind context on the
    // transaction client: with per-operation wrapper transactions this
    // UPDATE would have committed independently of the later failure.
    await expect(
      AuthContextManager.withContext(tenantContext(TENANT_A, ACCOUNT_A), () =>
        prisma.db.$transaction(async (tx) => {
          await tx.account.update({
            where: { id: ACCOUNT_A },
            data: { accountStatusCode: 'suspended' },
          });
          throw new Error('MID_TX_FAILURE');
        }),
      ),
    ).rejects.toThrow('MID_TX_FAILURE');
    const unchanged = await seed.account.findUniqueOrThrow({ where: { id: ACCOUNT_A } });
    expect(unchanged.accountStatusCode).toBe('active');
  });

  it('supports a nested transaction (savepoint) inside a bound interactive transaction', async () => {
    const result = await AuthContextManager.withContext(
      tenantContext(TENANT_A, ACCOUNT_A),
      () =>
        prisma.db.$transaction(async (tx) => {
          const inner = await tx.$transaction((innerTx) =>
            innerTx.account.findMany({ where: { id: { in: [ACCOUNT_A, ACCOUNT_B] } } }),
          );
          return inner.map((row) => row.id);
        }),
    );
    expect(result).toEqual([ACCOUNT_A]);
  });

  it('applies internal-system variables inside a worker-context interactive transaction', async () => {
    const vars = await AuthContextManager.withInternalContext(
      'cron',
      'order-event-worker',
      'regression coverage',
      () =>
        prisma.db.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<Array<{ actor: string; account: string }>>`
            SELECT
              coalesce(current_setting('app.actor_kind', true), '') AS actor,
              coalesce(current_setting('app.account_id', true), '') AS account`;
          return rows[0];
        }),
    );
    expect(vars).toEqual({ actor: 'platform', account: 'order-event-worker' });
  });

  it('denies all access without an auth context (fail-closed)', async () => {
    await expect(prisma.db.account.findMany()).rejects.toSatisfy(
      (e) => (e as { meta?: { reason?: string } }).meta?.reason === 'AUTH_CONTEXT_REQUIRED',
    );
  });
});
