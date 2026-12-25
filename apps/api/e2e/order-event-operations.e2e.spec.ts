import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import {
  OrderEventDeadLettersResponseSchema,
  OrderEventDeliveryMetricsResponseSchema,
  OrderEventReplayResponseSchema,
} from '@spareparts/contracts/checkout';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';
import { MetricsHooks } from '../src/infrastructure/observability';
import { OrderEventDeliveryService } from '../src/modules/orders/order-events/order-event-delivery.service';
import {
  createPrivilegedOrderRepository,
  seedAuthorizedOrderStaff,
  seedOrderWithEvent,
  withOrderEventActorTransaction,
} from '../src/modules/orders/tests/order-event-test-support';

describe('Order event operations boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;
  let restricted: PrismaClient;
  let tenantToken: string;
  let platformToken: string;
  let platformAccountId: string;
  let operationsRoleCode: string;
  let deadDeliveryId: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    restricted = createPrismaClient(restrictedDatabaseUrl);
    await privileged.$connect();
    await restricted.$connect();

    const tokens = new TokenService();
    const tenantIdentityId = ulid();
    const tenantAccountId = ulid();
    const tenantId = ulid();
    const tenantTokenFamily = ulid();
    const platformIdentityId = ulid();
    const platformTokenFamily = ulid();
    platformAccountId = ulid();
    operationsRoleCode = `test_order_event_ops_${ulid().toLowerCase()}`;
    tenantToken = await tokens.generateAccessToken({
      identityId: tenantIdentityId,
      accountId: tenantAccountId,
      scope: 'tenant',
      tenantId,
      tokenFamily: tenantTokenFamily,
    });
    platformToken = await tokens.generateAccessToken({
      identityId: platformIdentityId,
      accountId: platformAccountId,
      scope: 'platform',
      tokenFamily: platformTokenFamily,
    });

    await privileged.identity.create({
      data: {
        id: tenantIdentityId,
        email: `tenant-order-events-${tenantIdentityId.toLowerCase()}@example.test`,
      },
    });
    await privileged.account.create({
      data: {
        id: tenantAccountId,
        identityId: tenantIdentityId,
        scopeCode: 'tenant',
        tenantId,
        accountStatusCode: 'active',
      },
    });
    await privileged.session.create({
      data: {
        id: ulid(),
        identityId: tenantIdentityId,
        accountId: tenantAccountId,
        scopeCode: 'tenant',
        tenantId,
        tokenFamily: tenantTokenFamily,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    await privileged.identity.create({
      data: {
        id: platformIdentityId,
        email: `order-events-${platformIdentityId.toLowerCase()}@example.test`,
      },
    });
    await privileged.account.create({
      data: {
        id: platformAccountId,
        identityId: platformIdentityId,
        scopeCode: 'platform',
        tenantId: null,
        accountStatusCode: 'active',
      },
    });
    await privileged.role.create({
      data: {
        code: operationsRoleCode,
        scopeCode: 'platform',
        name: 'Order event operations test',
      },
    });
    for (const [code, action, description] of [
      ['view:order-event-operations', 'view', 'View durable order-event delivery operations'],
      ['act:order-event-replay', 'act', 'Replay dead-letter order-event deliveries with audit'],
    ] as const) {
      await privileged.permission.upsert({
        where: { code_scopeCode: { code, scopeCode: 'platform' } },
        update: {},
        create: { code, scopeCode: 'platform', action, description },
      });
    }
    await privileged.accountRole.create({
      data: {
        id: ulid(),
        accountId: platformAccountId,
        roleCode: operationsRoleCode,
        assignedBy: platformAccountId,
      },
    });
    await privileged.session.create({
      data: {
        id: ulid(),
        identityId: platformIdentityId,
        accountId: platformAccountId,
        scopeCode: 'platform',
        tenantId: null,
        tokenFamily: platformTokenFamily,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();

    const repository = createPrivilegedOrderRepository(privileged);
    const fixture = await seedOrderWithEvent(privileged, repository);
    await seedAuthorizedOrderStaff(privileged, fixture.tenantId);
    const worker = new OrderEventDeliveryService({ db: restricted } as never, new MetricsHooks());
    expect(await worker.fanoutPendingEvents(10)).toBe(1);
    const delivery = await privileged.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });
    const dead = await withOrderEventActorTransaction(
      restricted,
      { scope: 'system', accountId: 'order-event-operations-e2e' },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: delivery.id },
          data: {
            status: 'dead',
            attempts: 5,
            completedAt: new Date(),
            outcome: 'dead_lettered',
          },
        }),
    );
    expect(dead.count).toBe(1);
    deadDeliveryId = delivery.id;
  });

  async function setOperationsPermissions(permissions: string[]): Promise<void> {
    await privileged.rolePermission.deleteMany({ where: { roleCode: operationsRoleCode } });
    if (permissions.length > 0) {
      await privileged.rolePermission.createMany({
        data: permissions.map((permissionCode) => ({
          id: ulid(),
          roleCode: operationsRoleCode,
          permissionCode,
          permissionScopeCode: 'platform',
        })),
      });
    }
  }

  afterAll(async () => {
    await app.close();
    await privileged.$disconnect();
    await restricted.$disconnect();
  });

  it('rejects anonymous and tenant actors on operational surfaces', async () => {
    await setOperationsPermissions(['view:order-event-operations', 'act:order-event-replay']);
    for (const path of [
      '/admin/order-event-deliveries/metrics',
      '/admin/order-event-deliveries/dead-letters',
    ]) {
      await request(server).get(path).expect(401);
      await request(server).get(path).set('authorization', `Bearer ${tenantToken}`).expect(403);
    }
    await request(server)
      .post(`/admin/order-event-deliveries/${deadDeliveryId}/replay`)
      .expect(401);
    await request(server)
      .post(`/admin/order-event-deliveries/${deadDeliveryId}/replay`)
      .set('authorization', `Bearer ${tenantToken}`)
      .send({ reason: 'tenant actors cannot replay platform work' })
      .expect(403);
  });

  it('enforces read permission independently and returns contract-shaped bounded data', async () => {
    await setOperationsPermissions([]);
    await request(server)
      .get('/admin/order-event-deliveries/metrics')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(403);

    await setOperationsPermissions(['view:order-event-operations']);
    const metrics = await request(server)
      .get('/admin/order-event-deliveries/metrics')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(() => OrderEventDeliveryMetricsResponseSchema.parse(metrics.body)).not.toThrow();

    const deadLetters = await request(server)
      .get('/admin/order-event-deliveries/dead-letters')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    const parsed = OrderEventDeadLettersResponseSchema.parse(deadLetters.body);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.id).toBe(deadDeliveryId);
    expect(parsed.items[0]).not.toHaveProperty('recipientAccountId');
    expect(parsed.items[0]).not.toHaveProperty('errorMessage');

    await request(server)
      .post(`/admin/order-event-deliveries/${deadDeliveryId}/replay`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'read permission alone cannot replay' })
      .expect(403);
  });

  it('replays a dead letter only with action permission and returns its audit reference', async () => {
    await setOperationsPermissions(['act:order-event-replay']);
    const response = await request(server)
      .post(`/admin/order-event-deliveries/${deadDeliveryId}/replay`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'operator verified isolated recovery' })
      .expect(201);
    const parsed = OrderEventReplayResponseSchema.parse(response.body);
    expect(parsed).toMatchObject({ deliveryId: deadDeliveryId, status: 'pending' });

    const delivery = await privileged.orderEventDelivery.findUniqueOrThrow({
      where: { id: deadDeliveryId },
    });
    expect(delivery).toMatchObject({ status: 'pending', attempts: 0, completedAt: null });
    const audit = await privileged.platformAuditEvent.findUniqueOrThrow({
      where: { id: parsed.auditEventId },
    });
    expect(audit).toMatchObject({
      action: 'order_event_delivery_replay',
      outcome: 'succeeded',
      entityId: deadDeliveryId,
    });
  });
});
