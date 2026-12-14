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

/** Tenant settings and audit HTTP boundary e2e for isolation, permissions, mutation audit, and feed truthfulness. */
describe('Tenant settings and audit API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const managerIdentity = ulid();
  const viewerIdentity = ulid();
  const managerAccount = ulid();
  const viewerAccount = ulid();
  let managerToken: string;
  let viewerToken: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl)
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();

    await privileged.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Settings Boundary A', 'active', now(), now()),
        (${tenantB}, 'Settings Boundary B', 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`settings-manager-${tenantA}@example.com`}, 'active', now(), now()),
        (${viewerIdentity}, ${`settings-viewer-${tenantA}@example.com`}, 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${viewerAccount}, ${viewerIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:settings', 'tenant', 'view', 'View tenant settings', now(), now()),
        ('act:settings', 'tenant', 'act', 'Edit tenant settings', now(), now()),
        ('view:audit', 'tenant', 'view', 'View tenant audit log', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_settings_manager', 'tenant', 'Settings Manager', 'Settings fixture role', now(), now()),
        ('tenant_settings_viewer', 'tenant', 'Settings Viewer', 'Settings read fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_settings_manager', 'view:settings', 'tenant', 'settings fixture'),
        (${ulid()}, 'tenant_settings_manager', 'act:settings', 'tenant', 'settings fixture'),
        (${ulid()}, 'tenant_settings_manager', 'view:audit', 'tenant', 'settings fixture'),
        (${ulid()}, 'tenant_settings_viewer', 'view:settings', 'tenant', 'settings fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await privileged.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_settings_manager', ${managerAccount}, 'settings fixture', now()),
        (${ulid()}, ${viewerAccount}, 'tenant_settings_viewer', ${managerAccount}, 'settings fixture', now())`;

    const tokens = new TokenService();
    managerToken = await tokens.generateAccessToken({
      identityId: managerIdentity,
      accountId: managerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    viewerToken = await tokens.generateAccessToken({
      identityId: viewerIdentity,
      accountId: viewerAccount,
      scope: 'tenant',
      tenantId: tenantA,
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
    await privileged?.$disconnect();
  });

  it('enforces permissions on settings reads and writes', async () => {
    await request(server).get('/tenant/settings').expect(401);
    await request(server)
      .patch('/tenant/settings')
      .send({ name: 'x', reason: 'no auth attempt here' })
      .expect(401);
    // The viewer holds view:settings but not act:settings.
    await request(server)
      .get('/tenant/settings')
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);
    await request(server)
      .patch('/tenant/settings')
      .set('authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Viewer rename attempt', reason: 'viewer should not mutate' })
      .expect(403);
  });

  it('applies settings mutations with durable audit evidence and rejects no-ops', async () => {
    const updated = await request(server)
      .patch('/tenant/settings')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        description: 'Boundary fixture description',
        reason: 'boundary verification of settings audit',
      })
      .expect(200);

    expect(updated.body.settings.description).toBe('Boundary fixture description');
    expect(typeof updated.body.auditReference).toBe('string');
    expect(typeof updated.body.correlationId).toBe('string');

    const auditRow = await privileged.tenantSettingsAudit.findUnique({
      where: { id: updated.body.auditReference },
    });
    expect(auditRow?.tenantId).toBe(tenantA);
    expect(auditRow?.outcome).toBe('success');
    expect(auditRow?.actorAccountId).toBe(managerAccount);
    expect(auditRow?.changedKeys).toContain('description');

    await request(server)
      .patch('/tenant/settings')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        description: 'Boundary fixture description',
        reason: 'identical values must conflict',
      })
      .expect(409);

    const persisted = await privileged.tenant.findUnique({ where: { id: tenantB } });
    expect(persisted?.description).toBeNull();
  });

  it('enforces view:audit and serves only caller-tenant feed rows', async () => {
    await request(server).get('/tenant/audit').expect(401);
    await request(server)
      .get('/tenant/audit')
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(403);

    const feed = await request(server)
      .get('/tenant/audit?source=settings&limit=10')
      .set('authorization', `Bearer ${managerToken}`)
      .expect(200);

    expect(feed.body.events.length).toBeGreaterThan(0);
    for (const event of feed.body.events) {
      expect(event.source).toBe('settings');
      expect(event.entityId).toBe(tenantA);
    }
    const settingsEvent = feed.body.events[0];
    expect(settingsEvent.ref.startsWith('settings:')).toBe(true);

    const detail = await request(server)
      .get(`/tenant/audit/${encodeURIComponent(settingsEvent.ref)}`)
      .set('authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(detail.body.detail.changedKeys).toBeDefined();
    expect(detail.body.intent).toBe('tenant_settings_update');

    await request(server)
      .get('/tenant/audit/unknown-source:abc')
      .set('authorization', `Bearer ${managerToken}`)
      .expect(404);
  });

  it('resets verification on compliance edits, exports locked PDF evidence, and serves the public merchant profile', async () => {
    await privileged.tenant.update({
      where: { id: tenantA },
      data: { verificationStatus: 'verified', tinNumber: '0011112223' },
    });

    const complianceEdit = await request(server)
      .patch('/tenant/settings')
      .set('authorization', `Bearer ${managerToken}`)
      .send({ tinNumber: '0011112224', reason: 'correcting the taxpayer identification digit' })
      .expect(200);
    expect(complianceEdit.body.settings.verificationStatus).toBe('unverified');

    const auditRow = await privileged.tenantSettingsAudit.findFirst({
      where: { tenantId: tenantA },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditRow?.changedKeys).toContain('verificationStatus');
    expect(auditRow?.afterValues).toMatchObject({ verificationStatus: 'unverified' });

    await privileged.tenant.update({
      where: { id: tenantA },
      data: { verificationStatus: 'verified' },
    });
    const contactEdit = await request(server)
      .patch('/tenant/settings')
      .set('authorization', `Bearer ${managerToken}`)
      .send({ contactPhone: '+251911000000', reason: 'updating the public business contact phone' })
      .expect(200);
    expect(contactEdit.body.settings.verificationStatus).toBe('verified');

    const pdf = await request(server)
      .get(`/tenant/audit/${encodeURIComponent(`settings:${auditRow!.id}`)}/export`)
      .set('authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.length).toBeGreaterThan(1000);
    expect(pdf.body.slice(0, 5).toString()).toBe('%PDF-');
    expect(pdf.body.includes(Buffer.from('/Encrypt'))).toBe(true);

    const profile = await request(server).get(`/merchants/${tenantA}/profile`).expect(200);
    expect(profile.body.tenantId).toBe(tenantA);
    expect(profile.body.tinNumber).toBe('0011112224');
    expect(profile.body.verificationStatus).toBe('verified');
    expect(profile.body.memberSince).toBeDefined();

    await request(server).get(`/merchants/${tenantB}/profile`).expect(200);
    await privileged.tenant.update({ where: { id: tenantB }, data: { status: 'suspended' } });
    await request(server).get(`/merchants/${tenantB}/profile`).expect(404);
  });
});
