/**
 * Fail-closed RLS validation — real database, restricted role.
 *
 * Replaces the mock-based version: assertions run against real PostgreSQL
 * through the extended application client, so denials reflect the actual
 * extension gate plus RLS enforcement rather than stub behavior.
 */
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthContextManager } from '../../src/prisma/auth-context.extension';

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';

const authRequired = (e: unknown) =>
  (e as { meta?: { reason?: string } }).meta?.reason === 'AUTH_CONTEXT_REQUIRED';

describe('Fail-Closed RLS Validation', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
    AuthContextManager.clearContext();
  });

  it('blocks access to protected models without AuthContext', async () => {
    await expect(prisma.db.identity.findMany()).rejects.toSatisfy(authRequired);
    await expect(prisma.db.account.findMany()).rejects.toSatisfy(authRequired);
    await expect(prisma.db.session.findMany()).rejects.toSatisfy(authRequired);
  });

  it('allows system models without AuthContext', async () => {
    // AuthEvent is a system/audit model — must not require caller identity.
    const rows = await prisma.db.authEvent.findMany({ take: 1 });
    expect(Array.isArray(rows)).toBe(true);
  });

  it('allows access to protected models with a valid AuthContext', async () => {
    const rows = await AuthContextManager.withContext(
      { scope: 'customer', accountId: 'nonexistent', identityId: 'nonexistent' },
      () => prisma.db.account.findMany(),
    );
    expect(Array.isArray(rows)).toBe(true);
  });

  it('rejects requests with an invalid AuthContext shape', async () => {
    await expect(
      AuthContextManager.withContext(
        { scope: 'invalid-scope' } as never,
        () => prisma.db.account.findMany(),
      ),
    ).rejects.toBeTruthy();
  });
});
