import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
 * Platform shared-category governance regression suite.
 *
 * Asserts the Domain I ownership boundary at the HTTP surface: shared
 * hierarchical categories are created, refined and deactivated only by
 * platform actors holding act:catalog-reference with a mandatory reason,
 * every mutation lands in the platform audit trail, tenant-owned nodes are
 * invisible and unreachable on this surface, and tenant actors can never
 * create or mutate shared structure through any endpoint.
 */
describe('Catalog reference governance E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let platformToken: string;
  let viewerToken: string;
  let noGrantToken: string;
  let tenantToken: string;

  const tenantId = ulid();
  const tenantIdentity = ulid();
  const tenantAccount = ulid();
  const opsIdentity = ulid();
  const opsAccount = ulid();
  const viewerIdentity = ulid();
  const viewerAccount = ulid();
  const noGrantIdentity = ulid();
  const noGrantAccount = ulid();

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();

    // Durable authorization fixtures: real Identity/Account/Role/AccountRole
    // rows so the PermissionsGuard evaluates live grants rather than mocks.
    // The view-only role exercises permission independence; platform_operations
    // grants come from the canonical provisioning file applied to this database.
    await prisma.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantId}, 'Catalog Reference Tenant', 'active', now(), now())`;
    await prisma.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${tenantIdentity}, ${`catalog-ref-${tenantId}@example.com`}, 'active', now(), now()),
        (${opsIdentity}, ${`catalog-ref-ops-${tenantId}@example.com`}, 'active', now(), now()),
        (${viewerIdentity}, ${`catalog-ref-viewer-${tenantId}@example.com`}, 'active', now(), now()),
        (${noGrantIdentity}, ${`catalog-ref-nogrant-${tenantId}@example.com`}, 'active', now(), now())`;
    await prisma.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${tenantAccount}, ${tenantIdentity}, 'tenant', ${tenantId}, 'active', now(), now()),
        (${opsAccount}, ${opsIdentity}, 'platform', NULL, 'active', now(), now()),
        (${viewerAccount}, ${viewerIdentity}, 'platform', NULL, 'active', now(), now()),
        (${noGrantAccount}, ${noGrantIdentity}, 'platform', NULL, 'active', now(), now())`;
    // The shared test database is globally truncated between spec files, so
    // this suite re-seeds the canonical catalog-reference permission rows and
    // the platform_operations grants it depends on (mirroring the ops
    // provisioning file) instead of assuming provisioning state survives.
    await prisma.$executeRaw`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:catalog-reference', 'platform', 'view', 'View shared hierarchical product categories', now(), now()),
        ('act:catalog-reference', 'platform', 'act', 'Govern shared hierarchical product categories', now(), now()),
        ('view:catalog', 'tenant', 'view', 'View tenant catalog', now(), now()),
        ('act:catalog', 'tenant', 'act', 'Mutate tenant catalog', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING`;
    await prisma.$executeRaw`
      INSERT INTO "Role" (code, "scopeCode", name, "createdAt", "updatedAt") VALUES
        ('platform_operations', 'platform', 'Platform Operations', now(), now()),
        ('test_catalog_viewer', 'platform', 'Catalog viewer fixture', now(), now()),
        ('tenant_catalog_manager', 'tenant', 'Catalog manager fixture', now(), now())
      ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode") VALUES
        (${ulid()}, 'platform_operations', 'view:catalog-reference', 'platform'),
        (${ulid()}, 'platform_operations', 'act:catalog-reference', 'platform'),
        (${ulid()}, 'test_catalog_viewer', 'view:catalog-reference', 'platform'),
        (${ulid()}, 'tenant_catalog_manager', 'view:catalog', 'tenant'),
        (${ulid()}, 'tenant_catalog_manager', 'act:catalog', 'tenant')
      ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${opsAccount}, 'platform_operations', ${opsAccount}, 'catalog reference e2e fixture', now()),
        (${ulid()}, ${viewerAccount}, 'test_catalog_viewer', ${viewerAccount}, 'catalog reference e2e fixture', now()),
        (${ulid()}, ${tenantAccount}, 'tenant_catalog_manager', ${tenantAccount}, 'catalog reference e2e fixture', now())`;

    const tokens = new TokenService();
    platformToken = await tokens.generateAccessToken({
      identityId: opsIdentity,
      accountId: opsAccount,
      scope: 'platform',
    });
    viewerToken = await tokens.generateAccessToken({
      identityId: viewerIdentity,
      accountId: viewerAccount,
      scope: 'platform',
    });
    noGrantToken = await tokens.generateAccessToken({
      identityId: noGrantIdentity,
      accountId: noGrantAccount,
      scope: 'platform',
    });
    tenantToken = await tokens.generateAccessToken({
      identityId: tenantIdentity,
      accountId: tenantAccount,
      scope: 'tenant',
      tenantId,
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('rejects anonymous and tenant actors on the governance surface', async () => {
    await request(server).get('/admin/catalog/taxonomies').expect(401);
    await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${tenantToken}`)
      .expect(403);
    await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${tenantToken}`)
      .send({ label: 'Nope', parentId: null, reason: 'test' })
      .expect(403);
  });

  it('enforces view and act permissions independently', async () => {
    await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${noGrantToken}`)
      .expect(403);

    await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);
    await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${viewerToken}`)
      .send({ label: 'Engine Components', parentId: null, reason: 'test' })
      .expect(403);
  });

  it('requires a governance reason on every mutation', async () => {
    for (const body of [
      { label: 'Missing Reason', parentId: null },
      { label: 'Missing Reason', parentId: null, reason: '   ' },
    ]) {
      const res = await request(server)
        .post('/admin/catalog/taxonomies')
        .set('authorization', `Bearer ${platformToken}`)
        .send(body);
      expect(res.status).toBe(400);
    }
  });

  const run = ulid().slice(-6).toLowerCase();
  let rootId: string;
  let childId: string;

  it('creates shared categories with audit references and list visibility', async () => {
    const rootLabel = `Engine ${run}`;
    const created = await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: rootLabel, parentId: null, sortOrder: 10, reason: 'seed engine root' });
    expect(created.status).toBe(201);
    expect(created.body.taxonomy.label).toBe(rootLabel);
    expect(created.body.taxonomy.isPlatformOwned).toBe(true);
    expect(created.body.taxonomy.deletedAt).toBeNull();
    expect(typeof created.body.auditReference).toBe('string');
    expect(typeof created.body.correlationReference).toBe('string');
    rootId = created.body.taxonomy.id;

    const audit = await prisma.platformAuditEvent.findFirst({
      where: { id: created.body.auditReference },
    });
    expect(audit?.action).toBe('catalog_reference.taxonomy_create');
    expect(audit?.reason).toBe('seed engine root');

    const child = await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: `Pistons ${run}`, parentId: rootId, reason: 'seed child' });
    expect(child.status).toBe(201);
    expect(child.body.taxonomy.parentId).toBe(rootId);
    childId = child.body.taxonomy.id;

    const list = await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`);
    expect(list.status).toBe(200);
    const labels = list.body.taxonomies.map((t: { label: string }) => t.label);
    expect(labels).toContain(rootLabel);
    expect(labels).toContain(`Pistons ${run}`);
  });

  it('rejects duplicate labels within the same parent scope only', async () => {
    const duplicate = await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: `Pistons ${run}`, parentId: rootId, reason: 'duplicate attempt' });
    expect(duplicate.status).toBe(409);

    const otherScope = await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: `Pistons ${run}`, parentId: null, reason: 'same label different scope' });
    expect(otherScope.status).toBe(201);
  });

  it('refines labels and rejects cycles', async () => {
    const renamed = await request(server)
      .patch(`/admin/catalog/taxonomies/${childId}`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: `Piston Kits ${run}`, reason: 'naming correction' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.taxonomy.label).toBe(`Piston Kits ${run}`);

    const cycle = await request(server)
      .patch(`/admin/catalog/taxonomies/${rootId}`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ parentId: childId, reason: 'cycle attempt' });
    expect(cycle.status).toBe(400);

    const conflict = await request(server)
      .patch(`/admin/catalog/taxonomies/${childId}`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: `Engine ${run}`, parentId: null, reason: 'conflict attempt' });
    expect(conflict.status).toBe(409);
  });

  it('blocks deactivation with active children and deactivated parents reject new children', async () => {
    const blocked = await request(server)
      .post(`/admin/catalog/taxonomies/${rootId}/deactivate`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'premature deactivate' });
    expect(blocked.status).toBe(409);

    const childOff = await request(server)
      .post(`/admin/catalog/taxonomies/${childId}/deactivate`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'retire child' });
    expect(childOff.status).toBe(200);
    expect(childOff.body.taxonomy.deletedAt).not.toBeNull();

    const parentOff = await request(server)
      .post(`/admin/catalog/taxonomies/${rootId}/deactivate`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'retire root' });
    expect(parentOff.status).toBe(200);

    const underDeactivated = await request(server)
      .post('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: `Orphan ${run}`, parentId: rootId, reason: 'should fail' });
    expect(underDeactivated.status).toBe(404);

    const list = await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`);
    const rootRow = list.body.taxonomies.find((t: { id: string }) => t.id === rootId);
    expect(rootRow?.deletedAt).not.toBeNull();
  });

  it('tenant-owned nodes are invisible and unreachable on the platform surface', async () => {
    const tenantNode = await request(server)
      .post('/catalog/taxonomies')
      .set('authorization', `Bearer ${tenantToken}`)
      .send({ label: `Tenant Internal ${run}`, parentId: null });
    expect(tenantNode.status).toBe(201);
    const tenantNodeId = tenantNode.body.id;

    const list = await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`);
    const ids = list.body.taxonomies.map((t: { id: string }) => t.id);
    expect(ids).not.toContain(tenantNodeId);

    const touch = await request(server)
      .patch(`/admin/catalog/taxonomies/${tenantNodeId}`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ label: 'Platform takeover attempt', reason: 'isolation probe' });
    expect(touch.status).toBe(404);
  });

  it('tenant actors can never create shared platform-owned categories', async () => {
    const res = await request(server)
      .post('/catalog/taxonomies')
      .set('authorization', `Bearer ${tenantToken}`)
      .send({ label: `Shared Escalation ${run}`, parentId: null, isPlatformOwned: true });
    expect([400, 403]).toContain(res.status);

    const list = await request(server)
      .get('/admin/catalog/taxonomies')
      .set('authorization', `Bearer ${platformToken}`);
    const labels = list.body.taxonomies.map((t: { label: string }) => t.label);
    expect(labels).not.toContain(`Shared Escalation ${run}`);
  });
});
