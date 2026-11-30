import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

describe('Audit explorer boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let tenantToken: string;
  let platformToken: string;
  let authorization: { permissions: string[] };

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();

    const tokens = new TokenService();
    tenantToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'tenant',
      tenantId: ulid(),
    });
    platformToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'platform',
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    vi.spyOn(moduleFixture.get(AuthService), 'getAuthorizationContext').mockImplementation(
      async () => ({
        roles: ['test-platform'],
        permissions: authorization?.permissions ?? [],
      }),
    );
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('rejects anonymous and tenant actors on every surface', async () => {
    authorization = { permissions: ['view:audit', 'act:audit'] };
    for (const path of ['/admin/audit/events', '/admin/audit/actions', '/admin/audit/views']) {
      await request(server).get(path).expect(401);
      await request(server).get(path).set('authorization', `Bearer ${tenantToken}`).expect(403);
    }
    await request(server)
      .post('/admin/audit/export')
      .send({ filters: {}, reason: 'x', confirmed: true })
      .expect(401);
  });

  it('enforces view and act permissions independently', async () => {
    authorization = { permissions: [] };
    await request(server)
      .get('/admin/audit/events')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(403);

    authorization = { permissions: ['view:audit'] };
    await request(server)
      .get('/admin/audit/events')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    await request(server)
      .post('/admin/audit/views')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ name: 'x', filters: {} })
      .expect(403);
    await request(server)
      .post('/admin/audit/export')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        filters: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' },
        reason: 'x',
        confirmed: true,
      })
      .expect(403);
  });

  it('rejects unbounded exports and invalid filters', async () => {
    authorization = { permissions: ['view:audit', 'act:audit'] };
    await request(server)
      .post('/admin/audit/export')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ filters: {}, reason: 'x', confirmed: true })
      .expect(400);
    await request(server)
      .post('/admin/audit/export')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        filters: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' },
        reason: 'x',
        confirmed: false,
      })
      .expect(400);
    await request(server)
      .get('/admin/audit/events?outcome=bogus')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(400);
  });

  it('export appends an auditable platform record and returns bounded CSV', async () => {
    authorization = { permissions: ['view:audit', 'act:audit'] };
    const response = await request(server)
      .post('/admin/audit/export')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        filters: {
          from: '2020-01-01T00:00:00.000Z',
          to: '2020-04-01T00:00:00.000Z',
          source: 'platform',
        },
        reason: 'E2E export check',
        confirmed: true,
      })
      .expect(201);
    expect(response.body.exportReference).toBeDefined();
    expect(response.body.rowCount).toBeGreaterThanOrEqual(0);
    expect(response.body.csv).toContain('ref,occurred_at,source');

    const record = await prisma.platformAuditEvent.findFirst({
      where: { id: response.body.exportReference },
    });
    expect(record).not.toBeNull();
    expect(record?.action).toBe('audit_export');
    expect(record?.reason).toBe('E2E export check');

    const detail = await request(server)
      .get(`/admin/audit/events/platform:${response.body.exportReference}`)
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(detail.body.event.action).toBe('audit_export');
  });

  it('surfaces a governance action in the explorer and its detail (ADMINUI10-121)', async () => {
    authorization = { permissions: ['act:search-governance', 'view:audit'] };
    const action = await request(server)
      .post('/admin/search/synonyms')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        scope: 'global',
        key: `smoke-${ulid().toLowerCase()}`,
        terms: ['brake', 'braking'],
        reason: 'audit explorer smoke action',
      })
      .expect(201);
    expect(action.body.auditReference ?? action.body.correlationId).toBeDefined();

    const feed = await request(server)
      .get('/admin/audit/events?source=search&action=synonym_updated')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    const entry = feed.body.events.find(
      (event: { reason?: string }) => event.reason === 'audit explorer smoke action',
    );
    expect(entry).toBeDefined();
    expect(entry.source).toBe('search');
    expect(entry.outcome).toBe('succeeded');

    const detail = await request(server)
      .get(`/admin/audit/events/${encodeURIComponent(entry.ref)}`)
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(detail.body.event.action).toBe('synonym_updated');
    expect(detail.body.event.actor).toBeDefined();
    expect(detail.body.event.correlationId).toBeDefined();
    expect(JSON.stringify(detail.body)).not.toContain('beforeState');
    expect(JSON.stringify(detail.body)).not.toContain('afterState');
  });
});
