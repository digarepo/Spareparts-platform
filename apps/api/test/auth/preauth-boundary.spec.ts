/**
 * Pre-auth boundary capability tests (extension + DB function layer).
 *
 * The HTTP spec proves the anonymous *request* boundary. This spec proves
 * the *capability* boundary: even server-side code running inside
 * `withPreAuthContext` cannot exceed the whitelisted bootstrap operations,
 * and the SECURITY DEFINER bootstrap functions refuse to run outside the
 * anonymous actor kind — so no caller can turn them into a general
 * read/write oracle.
 */
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthContextManager } from '../../src/prisma/auth-context.extension';

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';

const isDenied = (e: unknown, reason: string) =>
  (e as { meta?: { reason?: string } }).meta?.reason === reason;

describe('PreAuthContext capability boundary', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  describe('model operations inside the boundary', () => {
    const inBoundary = <T>(fn: () => Promise<T>) =>
      AuthContextManager.withPreAuthContext('customer', undefined, fn);

    it('allows the whitelisted Identity lookup', async () => {
      const row = await inBoundary(() =>
        prisma.db.identity.findUnique({ where: { id: 'nonexistent' } }),
      );
      expect(row).toBeNull();
    });

    it('denies Identity enumeration (findMany is not whitelisted)', async () => {
      await expect(inBoundary(() => prisma.db.identity.findMany({ take: 1 }))).rejects.toSatisfy(
        (e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'),
      );
    });

    it('denies Identity.findFirst — arbitrary `where` would permit enumeration', async () => {
      await expect(
        inBoundary(() => prisma.db.identity.findFirst({ where: { email: { contains: 'a' } } })),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies Identity.findUniqueOrThrow — only findUnique is whitelisted', async () => {
      await expect(
        inBoundary(() => prisma.db.identity.findUniqueOrThrow({ where: { id: 'x' } })),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies arbitrary Account reads', async () => {
      await expect(inBoundary(() => prisma.db.account.findFirst())).rejects.toSatisfy((e) =>
        isDenied(e, 'PRE_AUTH_OPERATION_DENIED'),
      );
    });

    it('denies arbitrary Session reads', async () => {
      await expect(inBoundary(() => prisma.db.session.findFirst())).rejects.toSatisfy((e) =>
        isDenied(e, 'PRE_AUTH_OPERATION_DENIED'),
      );
    });

    it('denies arbitrary Account writes', async () => {
      await expect(
        inBoundary(() =>
          prisma.db.account.create({
            data: {
              id: 'forged',
              identityId: 'forged',
              scopeCode: 'platform',
              accountStatusCode: 'active',
            } as never,
          }),
        ),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies arbitrary Session writes/revocation', async () => {
      await expect(
        inBoundary(() => prisma.db.session.updateMany({ data: { revokedAt: new Date() } })),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });
  });

  describe('raw operations inside the boundary', () => {
    const inBoundary = <T>(fn: () => Promise<T>) =>
      AuthContextManager.withPreAuthContext('customer', undefined, fn);

    it('denies raw SQL that touches tables directly', async () => {
      await expect(
        inBoundary(() => prisma.db.$queryRaw`SELECT id FROM "Identity" LIMIT 1`),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies stacked statements', async () => {
      await expect(
        inBoundary(() => prisma.db.$queryRaw`SELECT app.get_auth_session(${'x'}::text); SELECT 1`),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies raw ops that invoke non-bootstrap functions', async () => {
      await expect(
        inBoundary(() => prisma.db.$queryRaw`SELECT app.nonexistent_fn()`),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies $executeRawUnsafe entirely', async () => {
      await expect(inBoundary(() => prisma.db.$executeRawUnsafe('SELECT 1'))).rejects.toSatisfy(
        (e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'),
      );
    });

    it('denies arbitrary set_config — session vars cannot be smuggled', async () => {
      await expect(
        inBoundary(
          () =>
            prisma.db
              .$queryRaw`SELECT set_config(${'app.actor_kind'}::text, ${'platform'}::text, ${true})`,
        ),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies set_config smuggled alongside a whitelisted function', async () => {
      // The gate inspects EVERY call expression, not just app.* refs —
      // a whitelisted function cannot be used as cover for session-var
      // manipulation or any other non-whitelisted call.
      await expect(
        inBoundary(
          () => prisma.db.$queryRaw`
            SELECT app.get_auth_session(${'x'}::text), set_config(${'app.actor_kind'}::text, ${'platform'}::text, ${true})`,
        ),
      ).rejects.toSatisfy((e) => isDenied(e, 'PRE_AUTH_OPERATION_DENIED'));
    });

    it('denies raw reads outside any context (fail-closed)', async () => {
      await expect(
        prisma.db.$queryRaw`SELECT app.get_auth_session(${'x'}::text)`,
      ).rejects.toSatisfy((e) => isDenied(e, 'AUTH_CONTEXT_REQUIRED'));
    });
  });

  describe('bootstrap function self-validation', () => {
    const inBoundary = <T>(fn: () => Promise<T>) =>
      AuthContextManager.withPreAuthContext('customer', undefined, fn);

    it('lookup returns nothing for an identity it cannot match', async () => {
      const rows = await inBoundary(
        () => prisma.db.$queryRaw`
          SELECT * FROM app.lookup_auth_account(${'no-such-identity'}::text, ${'customer'}::text, ${null}::text)`,
      );
      expect(rows).toEqual([]);
    });

    it('revocation by token family cannot name an arbitrary victim', async () => {
      // Caller supplies only an unguessable family; a bogus family revokes 0.
      const n = await inBoundary(
        () => prisma.db.$queryRaw<[{ revoke_sessions_by_token_family: number }]>`
          SELECT app.revoke_sessions_by_token_family(${'bogus-family'}::text)`,
      );
      expect(n[0].revoke_sessions_by_token_family).toBe(0);
    });

    it('binds RLS session variables to the same connection that runs the query', async () => {
      // Regression guard for the Prisma extension limitation where
      // `query(args)` inside $transaction executes on a DIFFERENT pooled
      // connection than the one holding set_config. If that regresses,
      // current_setting here returns '' instead of the context values.
      const rows = await AuthContextManager.withContext(
        { accountId: 'acct-1', identityId: 'id-1', scope: 'tenant', tenantId: 'tenant-a' },
        () =>
          AuthContextManager.withRlsTransaction(prisma.db, async (tx) => {
            const t = tx as { $queryRaw: PrismaService['db']['$queryRaw'] };
            return t.$queryRaw<[{ actor: string; tenant: string }]>`
              SELECT current_setting('app.actor_kind', true) AS actor,
                     current_setting('app.tenant_id', true) AS tenant`;
          }),
      );
      expect(rows[0]).toEqual({ actor: 'tenant', tenant: 'tenant-a' });
    });

    it('public read context cannot reach IAM models or invoke bootstrap functions', async () => {
      await expect(
        AuthContextManager.withPublicReadContext(() => prisma.db.account.findFirst()),
      ).rejects.toSatisfy((e) => isDenied(e, 'PUBLIC_READ_OPERATION_DENIED'));

      await expect(
        AuthContextManager.withPublicReadContext(
          () =>
            prisma.db
              .$queryRaw`SELECT * FROM app.lookup_auth_account(${'x'}::text, ${'customer'}::text, ${null}::text)`,
        ),
      ).rejects.toSatisfy((e) => isDenied(e, 'PUBLIC_READ_OPERATION_DENIED'));
    });

    it('keeps raw SQL denied in the default public-read boundary even inside a transaction', async () => {
      await expect(
        AuthContextManager.withPublicReadContext(() =>
          AuthContextManager.withRlsTransaction(prisma.db, async (tx) => {
            const t = tx as { $queryRawUnsafe: PrismaService['db']['$queryRawUnsafe'] };
            return t.$queryRawUnsafe('SELECT 1');
          }),
        ),
      ).rejects.toSatisfy((e) => isDenied(e, 'PUBLIC_READ_OPERATION_DENIED'));
    });

    it('keeps explicitly bounded public raw reads transaction-dependent', async () => {
      await expect(
        AuthContextManager.withPublicReadContext(() => prisma.db.$queryRawUnsafe('SELECT 1'), {
          allowTransactionalRawReads: true,
        }),
      ).rejects.toSatisfy((e) => isDenied(e, 'PUBLIC_READ_OPERATION_DENIED'));
    });

    it('binds explicitly bounded public raw reads to the public transaction actor', async () => {
      const rows = await AuthContextManager.withPublicReadContext(
        () =>
          AuthContextManager.withRlsTransaction(prisma.db, async (tx) => {
            const t = tx as { $queryRawUnsafe: PrismaService['db']['$queryRawUnsafe'] };
            return t.$queryRawUnsafe<Array<{ actor: string; tenant: string }>>(
              `SELECT current_setting('app.actor_kind', true) AS actor, current_setting('app.tenant_id', true) AS tenant`,
            );
          }),
        { allowTransactionalRawReads: true },
      );
      expect(rows[0]).toEqual({ actor: 'public', tenant: '' });
    });

    it('bootstrap functions refuse non-anonymous actors at the DB layer', async () => {
      // Internal-system context is not subject to the pre-auth whitelist, so
      // this raw call reaches the DB with actor_kind='platform' — proving
      // the function's own guard is the real authority, not the app gate.
      await expect(
        AuthContextManager.withInternalContext(
          'admin',
          'test',
          'db-guard-probe',
          () =>
            prisma.db.$queryRaw`
            SELECT app.bootstrap_register_customer(${'i'}::text, ${'e@e.com'}::text, ${'h'}::text, ${'a'}::text)`,
        ),
      ).rejects.toThrow(/anonymous pre-auth boundary/);
    });
  });
});
