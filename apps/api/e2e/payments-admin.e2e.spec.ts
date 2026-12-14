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

describe('Payments observability boundary E2E', () => {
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
    const authorizationSpy = vi
      .spyOn(moduleFixture.get(AuthService), 'getAuthorizationContext')
      .mockImplementation(async () => ({
        roles: ['test-platform'],
        permissions: authorization?.permissions ?? [],
      }));
    void authorizationSpy;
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

  async function seedProviderEvent() {
    return await prisma.paymentProviderEvent.create({
      data: {
        id: ulid(),
        provider: 'sandbox',
        providerEventId: `evt_raw_${ulid()}`,
        eventType: 'payment.completed',
        occurredAt: new Date(),
        rawPayload: { pan: '4111111111111111', customerEmail: 'payer@example.com' },
        processingStatus: 'processed',
      },
    });
  }

  it('rejects anonymous and tenant actors on every tier', async () => {
    authorization = { permissions: ['view:payments'] };
    for (const path of [
      '/admin/payments/metrics',
      '/admin/payments/events',
      `/admin/payments/events/${ulid()}`,
    ]) {
      await request(server).get(path).expect(401);
      await request(server).get(path).set('authorization', `Bearer ${tenantToken}`).expect(403);
    }
  });

  it('enforces tier permissions independently', async () => {
    authorization = { permissions: [] };
    await request(server)
      .get('/admin/payments/metrics')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(403);

    authorization = { permissions: ['view:payments'] };
    await request(server)
      .get('/admin/payments/metrics')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    await request(server)
      .get('/admin/payments/events')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(403);

    authorization = { permissions: ['view:payments', 'view:payment-events'] };
    await request(server)
      .get(`/admin/payments/events/${ulid()}`)
      .set('authorization', `Bearer ${platformToken}`)
      .expect(403);
  });

  it('returns bounded aggregates with no identifiers', async () => {
    authorization = { permissions: ['view:payments'] };
    const response = await request(server)
      .get('/admin/payments/metrics?window=24h')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(response.body.window).toBe('24h');
    expect(response.body).toHaveProperty('payments.total');
    expect(response.body).toHaveProperty('providerEvents.total');
    const serialized = JSON.stringify(response.body);
    for (const forbidden of ['customerId', 'tenantId', 'orderId', 'paymentId']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('rejects invalid metrics windows', async () => {
    authorization = { permissions: ['view:payments'] };
    await request(server)
      .get('/admin/payments/metrics?window=365d')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(400);
  });

  it('lists and drills into events without leaking raw provider or customer data', async () => {
    const event = await seedProviderEvent();
    authorization = {
      permissions: ['view:payments', 'view:payment-events', 'view:payment-event-detail'],
    };
    const list = await request(server)
      .get('/admin/payments/events')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    const listed = list.body.events.find((entry: { id: string }) => entry.id === event.id);
    expect(listed).toBeDefined();
    expect(listed.providerEventId).toBeUndefined();
    expect(JSON.stringify(list.body)).not.toContain(event.providerEventId);

    const detail = await request(server)
      .get(`/admin/payments/events/${event.id}`)
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    const serialized = JSON.stringify(detail.body);
    for (const forbidden of [
      event.providerEventId,
      '4111111111111111',
      'payer@example.com',
      'rawPayload',
      'customerId',
      'tenantId',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(detail.body.event.providerEventDigest).toMatch(/^[a-f0-9]{16}$/);
    expect(detail.body.payment).toBeNull();
  });
});
