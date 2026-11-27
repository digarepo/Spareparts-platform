import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AuthContextManager,
  type AuthContext,
  type InternalSystemContext,
} from '../../src/prisma/auth-context.extension';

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

const RUN = `searchrls${Date.now().toString(36)}`;
const TENANT_A = `tenant-a-${RUN}`;
const TENANT_B = `tenant-b-${RUN}`;

function tenantContext(tenantId: string): AuthContext {
  return {
    scope: 'tenant',
    tenantId,
    accountId: `account-${tenantId}`,
    identityId: `identity-${tenantId}`,
  };
}

function systemContext(reason: string): InternalSystemContext {
  return {
    scope: 'system',
    accountId: 'search-rls-test-system',
    identityId: 'search-rls-test-system',
    isInternalSystem: true,
    systemType: 'admin',
    reason,
  };
}

describe('Search governance RLS', () => {
  let prisma: PrismaService;
  let seed: PrismaClient;

  beforeAll(async () => {
    seed = createPrismaClient(SEED_URL);
    await seed.tenant.createMany({
      data: [
        { id: TENANT_A, name: `Search RLS A ${RUN}` },
        { id: TENANT_B, name: `Search RLS B ${RUN}` },
      ],
    });
    await seed.searchRelevanceConfig.createMany({
      data: [
        {
          id: `${RUN}-global`,
          scopeType: 'global',
          configType: 'synonym',
          key: `global-${RUN}`,
          value: { terms: ['brake', 'braking'] },
          version: 1,
          status: 'active',
          reason: 'rls fixture',
          createdBy: 'search-rls-test',
        },
        {
          id: `${RUN}-tenant-a`,
          scopeType: 'tenant',
          tenantId: TENANT_A,
          configType: 'synonym',
          key: `tenant-${RUN}`,
          value: { terms: ['axle', 'axel'] },
          version: 1,
          status: 'active',
          reason: 'rls fixture',
          createdBy: 'search-rls-test',
        },
        {
          id: `${RUN}-tenant-b`,
          scopeType: 'tenant',
          tenantId: TENANT_B,
          configType: 'synonym',
          key: `tenant-${RUN}`,
          value: { terms: ['rotor', 'disc'] },
          version: 1,
          status: 'active',
          reason: 'rls fixture',
          createdBy: 'search-rls-test',
        },
      ],
    });
    await seed.searchAuditLog.create({
      data: {
        id: `${RUN}-audit`,
        actorId: 'search-rls-test',
        actorScope: 'platform',
        changeType: 'synonym_updated',
        entityType: 'search_relevance_config',
        entityId: `${RUN}-global`,
        reason: 'rls immutability fixture',
      },
    });

    prisma = new PrismaService();
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
    await seed.$disconnect();
  });

  it('allows tenant actors to read global and own-tenant config but never other-tenant config', async () => {
    const rows = await AuthContextManager.withContext(tenantContext(TENANT_A), () =>
      prisma.db.searchRelevanceConfig.findMany({
        where: { key: { in: [`global-${RUN}`, `tenant-${RUN}`] } },
      }),
    );
    expect(new Set(rows.map((row) => row.id))).toEqual(
      new Set([`${RUN}-global`, `${RUN}-tenant-a`]),
    );
  });

  it('denies tenant writes to search relevance configuration', async () => {
    await expect(
      AuthContextManager.withContext(tenantContext(TENANT_A), () =>
        prisma.db.searchRelevanceConfig.create({
          data: {
            id: `${RUN}-tenant-write`,
            scopeType: 'tenant',
            tenantId: TENANT_A,
            configType: 'synonym',
            key: `write-${RUN}`,
            value: { terms: ['one', 'two'] },
            version: 1,
            reason: 'tenant write must fail',
            createdBy: `account-${TENANT_A}`,
          },
        }),
      ),
    ).rejects.toBeTruthy();
  });

  it('enforces exactly one active governed configuration version at the database invariant layer', async () => {
    await expect(
      seed.searchRelevanceConfig.create({
        data: {
          id: `${RUN}-duplicate-active`,
          scopeType: 'global',
          configType: 'synonym',
          key: `global-${RUN}`,
          value: { terms: ['duplicate', 'active'] },
          version: 2,
          reason: 'duplicate active invariant probe',
          createdBy: 'search-rls-test',
        },
      }),
    ).rejects.toBeTruthy();
  });

  it('rejects audit update and delete even under the explicit internal system boundary', async () => {
    await expect(
      AuthContextManager.withContext(systemContext('audit update immutability probe'), () =>
        prisma.db.searchAuditLog.update({
          where: { id: `${RUN}-audit` },
          data: { reason: 'must not mutate' },
        }),
      ),
    ).rejects.toBeTruthy();
    await expect(
      AuthContextManager.withContext(systemContext('audit delete immutability probe'), () =>
        prisma.db.searchAuditLog.delete({ where: { id: `${RUN}-audit` } }),
      ),
    ).rejects.toBeTruthy();
    const unchanged = await seed.searchAuditLog.findUnique({ where: { id: `${RUN}-audit` } });
    expect(unchanged?.reason).toBe('rls immutability fixture');
  });
});
