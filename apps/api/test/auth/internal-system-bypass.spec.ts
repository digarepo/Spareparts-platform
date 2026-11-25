/**
 * Internal system bypass — real database, restricted role.
 *
 * Replaces the mock-based version. Proves that `withInternalContext`
 * operations (a) execute against the real DB under the platform actor
 * mapping, and (b) are audit-logged — while remaining constrained by RLS
 * (the platform actor sees only platform-scope rows, never tenant data).
 */
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthContextManager } from '../../src/prisma/auth-context.extension';

const DEV_URL = process.env.DATABASE_URL;
const TEST_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';
process.env.DATABASE_URL = TEST_URL;
const SEED_URL =
  process.env.SEED_DATABASE_URL ||
  (DEV_URL
    ? DEV_URL.replace(/\/[^/?]+(\?.*)?$/, `/${new URL(TEST_URL).pathname.slice(1)}`)
    : TEST_URL);

const RUN = `isb${Date.now().toString(36)}`;
const TENANT = `tenant-${RUN}`;
const IDENTITY = `idn-${RUN}`;
const ACCOUNT = `acct-${RUN}`;

describe('Internal System Bypass', () => {
  let prisma: PrismaService;
  let seed: PrismaClient;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    // Seed a tenant-scope account via the privileged migration role so the
    // isolation assertion below is non-vacuous.
    seed = createPrismaClient(SEED_URL);
    await seed.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt")
      VALUES (${IDENTITY}, ${IDENTITY + '@example.com'}, 'active', now(), now())`;
    await seed.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt")
      VALUES (${ACCOUNT}, ${IDENTITY}, 'tenant', ${TENANT}, 'active', now(), now())`;

    prisma = new PrismaService();
    await prisma.onModuleInit();
    warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterAll(async () => {
    warnSpy.mockRestore();
    await prisma.onModuleDestroy();
    await seed.$executeRaw`DELETE FROM "Account" WHERE id = ${ACCOUNT}`;
    await seed.$executeRaw`DELETE FROM "Identity" WHERE id = ${IDENTITY}`;
    await seed.$disconnect();
  });

  it('allows internal operations and logs the bypass', async () => {
    const rows = await AuthContextManager.withInternalContext(
      'seeder',
      'system',
      'Database seeding operation',
      () => prisma.db.account.findMany(),
    );

    expect(Array.isArray(rows)).toBe(true);
    // Internal bypass is heavily logged — never silent.
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('INTERNAL SYSTEM'),
      expect.objectContaining({ systemType: 'seeder' }),
    );
  });

  it('internal context still cannot see tenant-scoped rows', async () => {
    // Internal context maps to the 'platform' actor kind; RLS limits it to
    // platform-scope accounts — it is an audit lane, not a data bypass.
    const rows = await AuthContextManager.withInternalContext(
      'cron',
      'system',
      'Scheduled job',
      () => prisma.db.account.findMany(),
    );

    expect(rows.every((r) => r.scopeCode === 'platform')).toBe(true);
    // The seeded tenant account must be invisible to the platform actor.
    expect(rows.map((r) => r.id)).not.toContain(ACCOUNT);
  });
});
