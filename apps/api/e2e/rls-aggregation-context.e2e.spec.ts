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

/**
 * RLS aggregation-context regression suite.
 *
 * Regression evidence for the pagination-total defect: prisma count/groupBy/
 * aggregate operations were exempt from RLS session-variable installation,
 * so every aggregation executed outside an RLS transaction failed closed to
 * zero rows under the restricted production-shaped database role. These
 * tests run against the restricted role and assert exact pagination totals
 * across multiple tenants, platform scope, and empty datasets.
 */
describe('RLS aggregation context regression E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const cohort = ulid().slice(0, 12);
  const tenantA = ulid();
  const tenantB = ulid();
  const tenantC = ulid();

  const platformCallerIdentity = ulid();
  const platformCallerAccount = ulid();
  const tenantACallerIdentity = ulid();
  const tenantACallerAccount = ulid();
  const tenantBCallerIdentity = ulid();
  const tenantBCallerAccount = ulid();
  const tenantCCallerIdentity = ulid();
  const tenantCCallerAccount = ulid();

  let platformToken: string;
  let tenantAToken: string;
  let tenantBToken: string;
  let tenantCToken: string;

  const PLATFORM_STAFF_COUNT = 12;
  const TENANT_A_STAFF_COUNT = 3;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();
    await seedFixtures(privileged);

    const tokens = new TokenService();
    platformToken = await tokens.generateAccessToken({
      identityId: platformCallerIdentity,
      accountId: platformCallerAccount,
      scope: 'platform',
    });
    tenantAToken = await tokens.generateAccessToken({
      identityId: tenantACallerIdentity,
      accountId: tenantACallerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    tenantBToken = await tokens.generateAccessToken({
      identityId: tenantBCallerIdentity,
      accountId: tenantBCallerAccount,
      scope: 'tenant',
      tenantId: tenantB,
    });
    tenantCToken = await tokens.generateAccessToken({
      identityId: tenantCCallerIdentity,
      accountId: tenantCCallerAccount,
      scope: 'tenant',
      tenantId: tenantC,
    });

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
    await privileged?.$disconnect();
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:staff', 'platform', 'view', 'View platform staff', now(), now()),
        ('view:staff', 'tenant', 'view', 'View tenant staff', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('rls_agg_platform_viewer', 'platform', 'RLS Agg Platform Viewer', 'aggregation fixture', now(), now()),
        ('rls_agg_tenant_viewer', 'tenant', 'RLS Agg Tenant Viewer', 'aggregation fixture', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'rls_agg_platform_viewer', 'view:staff', 'platform', 'aggregation fixture'),
        (${ulid()}, 'rls_agg_tenant_viewer', 'view:staff', 'tenant', 'aggregation fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;

    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Agg Tenant A', 'active', now(), now()),
        (${tenantB}, 'Agg Tenant B', 'active', now(), now()),
        (${tenantC}, 'Agg Tenant C', 'active', now(), now())`;

    // Platform caller and cohort of exactly PLATFORM_STAFF_COUNT staff whose
    // emails share a unique searchable prefix.
    const platformCaller = { identityId: platformCallerIdentity, accountId: platformCallerAccount };
    await insertIdentityAccountRaw(
      db,
      platformCaller,
      `rlsagg-caller-${cohort}@example.com`,
      'platform',
      null,
    );
    await assignRole(db, platformCaller.accountId, 'rlsagg-caller', 'rls_agg_platform_viewer');
    for (let index = 0; index < PLATFORM_STAFF_COUNT; index += 1) {
      const member = await insertIdentityAccountRaw(
        db,
        null,
        `rlsagg-cohort-${cohort}-${index}@example.com`,
        'platform',
        null,
      );
      await assignRole(db, member.accountId, 'rlsagg-caller', 'rls_agg_platform_viewer');
    }

    // Tenant callers and per-tenant staff cohorts. Tenant callers themselves
    // count as staff of their tenant, so tenant totals below include them.
    await insertIdentityAccountRaw(
      db,
      { identityId: tenantACallerIdentity, accountId: tenantACallerAccount },
      `rlsagg-ta-caller-${cohort}@example.com`,
      'tenant',
      tenantA,
    );
    await assignRole(db, tenantACallerAccount, 'rlsagg-ta', 'rls_agg_tenant_viewer');
    for (let index = 0; index < TENANT_A_STAFF_COUNT; index += 1) {
      const member = await insertIdentityAccountRaw(
        db,
        null,
        `rlsagg-ta-${cohort}-${index}@example.com`,
        'tenant',
        tenantA,
      );
      await assignRole(db, member.accountId, 'rlsagg-ta', 'rls_agg_tenant_viewer');
    }

    await insertIdentityAccountRaw(
      db,
      { identityId: tenantBCallerIdentity, accountId: tenantBCallerAccount },
      `rlsagg-tb-caller-${cohort}@example.com`,
      'tenant',
      tenantB,
    );
    await assignRole(db, tenantBCallerAccount, 'rlsagg-tb', 'rls_agg_tenant_viewer');

    // Tenant C has exactly one staff account: its own caller.
    await insertIdentityAccountRaw(
      db,
      { identityId: tenantCCallerIdentity, accountId: tenantCCallerAccount },
      `rlsagg-tc-caller-${cohort}@example.com`,
      'tenant',
      tenantC,
    );
    await assignRole(db, tenantCCallerAccount, 'rlsagg-tc', 'rls_agg_tenant_viewer');
  }

  async function insertIdentityAccountRaw(
    db: PrismaClient,
    fixed: { identityId: string; accountId: string } | null,
    email: string,
    scope: 'platform' | 'tenant',
    tenantId: string | null,
  ): Promise<{ identityId: string; accountId: string }> {
    const identityId = fixed?.identityId ?? ulid();
    const accountId = fixed?.accountId ?? ulid();
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${identityId}, ${email}, 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${accountId}, ${identityId}, ${scope}, ${tenantId}, 'active', now(), now())`;
    return { identityId, accountId };
  }

  async function assignRole(
    db: PrismaClient,
    accountId: string,
    assignedBySeed: string,
    roleCode: string,
  ): Promise<void> {
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${accountId}, ${roleCode}, ${accountId}, 'aggregation fixture', now())`;
  }

  describe('platform staff list pagination', () => {
    it('reports exact totals for a searchable cohort on page one', async () => {
      const response = await request(server)
        .get(`/admin/staff?q=rlsagg-cohort-${cohort}&page=1&page_size=10`)
        .set('authorization', `Bearer ${platformToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(PLATFORM_STAFF_COUNT);
      expect(response.body.pagination.totalPages).toBe(2);
      expect(response.body.staff).toHaveLength(10);
    });

    it('reports exact totals on the final partial page', async () => {
      const response = await request(server)
        .get(`/admin/staff?q=rlsagg-cohort-${cohort}&page=2&page_size=10`)
        .set('authorization', `Bearer ${platformToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(PLATFORM_STAFF_COUNT);
      expect(response.body.staff).toHaveLength(2);
    });
  });

  describe('tenant staff list pagination across multiple tenants', () => {
    it('reports exact totals for tenant A including its caller', async () => {
      const response = await request(server)
        .get('/tenant/staff?page=1&page_size=10')
        .set('authorization', `Bearer ${tenantAToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(TENANT_A_STAFF_COUNT + 1);
    });

    it('reports exact totals for tenant B', async () => {
      const response = await request(server)
        .get('/tenant/staff?page=1&page_size=10')
        .set('authorization', `Bearer ${tenantBToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(1);
    });

    it('reports exactly one staff account for single-member tenant C', async () => {
      const response = await request(server)
        .get('/tenant/staff?page=1&page_size=10')
        .set('authorization', `Bearer ${tenantCToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(1);
      expect(response.body.staff).toHaveLength(1);
    });

    it('reports a correct zero total for an empty filtered dataset', async () => {
      const response = await request(server)
        .get('/tenant/staff?status=suspended&page=1&page_size=10')
        .set('authorization', `Bearer ${tenantAToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(0);
      expect(response.body.pagination.totalPages).toBe(0);
      expect(response.body.staff).toHaveLength(0);
    });

    it('does not leak tenant A staff into tenant B totals', async () => {
      const response = await request(server)
        .get(`/tenant/staff?q=rlsagg-ta-${cohort}&page=1&page_size=10`)
        .set('authorization', `Bearer ${tenantBToken}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(0);
    });
  });
});
