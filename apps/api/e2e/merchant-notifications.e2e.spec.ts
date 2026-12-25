import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import {
  MerchantNotificationListResponseSchema,
  MerchantUnreadCountResponseSchema,
  MerchantNotificationPreferencesSchema,
  MerchantPushSubscriptionListResponseSchema,
  PushVapidKeyResponseSchema,
  TenantOperatingHoursResponseSchema,
} from '@spareparts/contracts/tenant';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';
import {
  createPrivilegedOrderRepository,
  seedOrderWithEvent,
  withOrderEventActorTransaction,
} from '../src/modules/orders/tests/order-event-test-support';

/**
 * End-to-end coverage of the recipient-scoped merchant notification surface
 * against the restricted database role with RLS enforcement active.
 */
describe('Merchant notifications E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;
  let restricted: PrismaClient;

  let tenantId: string;
  let ownerToken: string;
  let ownerAccountId: string;
  let staffToken: string;
  let staffAccountId: string;
  let orderId: string;

  async function seedTenantStaff(input: {
    roleCode: 'tenant_owner' | 'tenant_operations';
    emailTag: string;
  }): Promise<{ accountId: string; token: string }> {
    const tokens = new TokenService();
    const identityId = ulid();
    const accountId = ulid();
    const tokenFamily = ulid();
    await privileged.identity.create({
      data: { id: identityId, email: `${input.emailTag}-${identityId.toLowerCase()}@example.test` },
    });
    await privileged.account.create({
      data: {
        id: accountId,
        identityId,
        scopeCode: 'tenant',
        tenantId,
        accountStatusCode: 'active',
      },
    });
    // Roles are upserted per canonical tenant taxonomy; owners carry the
    // settings permissions exercised by the operating-hours boundary.
    await privileged.role.upsert({
      where: { code: input.roleCode },
      update: {},
      create: { code: input.roleCode, scopeCode: 'tenant', name: input.roleCode },
    });
    // Both roles act on orders in this fixture; owners additionally carry
    // the settings permissions exercised by the operating-hours boundary.
    const permissionCodes =
      input.roleCode === 'tenant_owner'
        ? (['act:orders', 'view:settings', 'act:settings'] as const)
        : (['act:orders'] as const);
    {
      for (const code of permissionCodes) {
        const [action] = code.split(':');
        await privileged.permission.upsert({
          where: { code_scopeCode: { code, scopeCode: 'tenant' } },
          update: {},
          create: { code, scopeCode: 'tenant', action, description: code },
        });
        await privileged.rolePermission.upsert({
          where: {
            roleCode_permissionCode_permissionScopeCode: {
              roleCode: input.roleCode,
              permissionCode: code,
              permissionScopeCode: 'tenant',
            },
          },
          update: {},
          create: {
            id: `rp-${ulid().toLowerCase()}`,
            roleCode: input.roleCode,
            permissionCode: code,
            permissionScopeCode: 'tenant',
          },
        });
      }
    }
    await privileged.accountRole.create({
      data: { id: ulid(), accountId, roleCode: input.roleCode, assignedBy: accountId },
    });
    await privileged.session.create({
      data: {
        id: ulid(),
        identityId,
        accountId,
        scopeCode: 'tenant',
        tenantId,
        tokenFamily,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    const token = await tokens.generateAccessToken({
      identityId,
      accountId,
      scope: 'tenant',
      tenantId,
      tokenFamily,
    });
    return { accountId, token };
  }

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
    tenantId = fixture.tenantId;
    orderId = fixture.order.id;

    const owner = await seedTenantStaff({ roleCode: 'tenant_owner', emailTag: 'notif-owner' });
    ownerAccountId = owner.accountId;
    ownerToken = owner.token;
    const staff = await seedTenantStaff({ roleCode: 'tenant_operations', emailTag: 'notif-staff' });
    staffAccountId = staff.accountId;
    staffToken = staff.token;

    // Seed one inbox delivery and notification entry per recipient exactly
    // matching the worker completion shape.
    const event = await privileged.orderEvent.findFirstOrThrow({
      where: { tenantId, aggregateId: orderId },
    });
    for (const accountId of [ownerAccountId, staffAccountId]) {
      const deliveryId = ulid();
      await withOrderEventActorTransaction(
        privileged,
        { scope: 'system', accountId: 'merchant-notifications-e2e-fixture' },
        async (tx) => {
          await tx.orderEventDelivery.create({
            data: {
              id: deliveryId,
              eventId: event.id,
              tenantId,
              orderId,
              recipientAccountId: accountId,
              channel: 'merchant_inbox',
              reminderStage: 'initial',
              status: 'pending',
              scheduledAt: new Date(),
              nextAttemptAt: new Date(),
              updatedAt: new Date(),
            },
          });
          await tx.orderEventDelivery.updateMany({
            where: { id: deliveryId },
            data: { status: 'delivered', completedAt: new Date(), outcome: 'inbox_written' },
          });
          await tx.merchantNotificationEntry.create({
            data: {
              id: ulid(),
              tenantId,
              recipientAccountId: accountId,
              orderId,
              eventId: event.id,
              deliveryId,
              kind: 'order_action_required',
              title: 'New order needs confirmation',
              body: 'A buyer is waiting for your store to confirm this order.',
              reminderStage: 'initial',
              schemaVersion: 1,
            },
          });
        },
      );
    }
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
    await restricted?.$disconnect();
  });

  it('lists only the recipient own notifications with contract-valid envelopes', async () => {
    const ownerResponse = await request(server)
      .get('/tenant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const parsed = MerchantNotificationListResponseSchema.parse(ownerResponse.body);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.orderId).toBe(orderId);
    expect(parsed.items[0]?.readAt).toBeNull();
    expect(parsed.unreadCount).toBe(1);

    const staffResponse = await request(server)
      .get('/tenant/notifications')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    const staffParsed = MerchantNotificationListResponseSchema.parse(staffResponse.body);
    expect(staffParsed.items).toHaveLength(1);
    expect(staffParsed.items[0]?.id).not.toBe(parsed.items[0]?.id);
  });

  it('reports unread counts per recipient and marks entries read', async () => {
    const unread = await request(server)
      .get('/tenant/notifications/unread-count')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(MerchantUnreadCountResponseSchema.parse(unread.body).unreadCount).toBe(1);

    const list = await request(server)
      .get('/tenant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const id = MerchantNotificationListResponseSchema.parse(list.body).items[0]!.id;

    await request(server)
      .post(`/tenant/notifications/${id}/read`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    const after = await request(server)
      .get('/tenant/notifications/unread-count')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(MerchantUnreadCountResponseSchema.parse(after.body).unreadCount).toBe(0);

    // The other recipient is unaffected.
    const staffUnread = await request(server)
      .get('/tenant/notifications/unread-count')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(MerchantUnreadCountResponseSchema.parse(staffUnread.body).unreadCount).toBe(1);
  });

  it('rejects reading another recipient entry', async () => {
    const staffList = await request(server)
      .get('/tenant/notifications')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    const staffEntryId = MerchantNotificationListResponseSchema.parse(staffList.body).items[0]!.id;

    await request(server)
      .post(`/tenant/notifications/${staffEntryId}/read`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });

  it('marks all recipient entries read in one call', async () => {
    const response = await request(server)
      .post('/tenant/notifications/read-all')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
    expect(response.body).toMatchObject({ markedRead: 1 });
  });

  it('round-trips notification preferences with canonical validation', async () => {
    const initial = await request(server)
      .get('/tenant/notification-preferences')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const defaults = MerchantNotificationPreferencesSchema.parse(initial.body);
    expect(defaults.pushEnabled).toBe(true);
    expect(defaults.smsFallbackEnabled).toBe(false);

    const updated = await request(server)
      .patch('/tenant/notification-preferences')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ pushEnabled: false, smsFallbackEnabled: true, smsPhone: '+251911234567' })
      .expect(200);
    const parsed = MerchantNotificationPreferencesSchema.parse(updated.body);
    expect(parsed.pushEnabled).toBe(false);
    expect(parsed.smsFallbackEnabled).toBe(true);
    expect(parsed.smsPhone).toBe('+251911234567');

    await request(server)
      .patch('/tenant/notification-preferences')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ smsPhone: 'not-a-phone' })
      .expect(400);
  });

  it('enrolls, lists, and deletes push subscriptions without exposing endpoint material', async () => {
    const vapid = await request(server)
      .get('/tenant/push-subscriptions/vapid-key')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    PushVapidKeyResponseSchema.parse(vapid.body);

    const endpoint = `https://push.example.test/${ulid()}`;
    const enroll = await request(server)
      .post('/tenant/push-subscriptions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        endpoint,
        keys: {
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
        deviceLabel: 'Owner phone',
      })
      .expect(201);
    expect(enroll.body.id).toBeTruthy();
    expect(JSON.stringify(enroll.body)).not.toContain(endpoint);

    const list = await request(server)
      .get('/tenant/push-subscriptions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const parsed = MerchantPushSubscriptionListResponseSchema.parse(list.body);
    expect(parsed.items).toHaveLength(1);
    expect(JSON.stringify(parsed)).not.toContain(endpoint);

    // Staff cannot remove the owner row.
    await request(server)
      .delete(`/tenant/push-subscriptions/${enroll.body.id}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(404);

    await request(server)
      .delete(`/tenant/push-subscriptions/${enroll.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
  });

  it('unsubscribes by endpoint during sign-out without echoing material', async () => {
    const endpoint = `https://push.example.test/${ulid()}`;
    await request(server)
      .post('/tenant/push-subscriptions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        endpoint,
        keys: {
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
      })
      .expect(201);

    const response = await request(server)
      .post('/tenant/push-subscriptions/unsubscribe')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ endpoint })
      .expect(201);
    expect(response.body).toMatchObject({ deleted: true });
    expect(JSON.stringify(response.body)).not.toContain(endpoint);
  });

  it('reads and replaces operating hours with settings permission', async () => {
    const read = await request(server)
      .get('/tenant/settings/operating-hours')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    TenantOperatingHoursResponseSchema.parse(read.body);

    const replaced = await request(server)
      .put('/tenant/settings/operating-hours')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        days: [
          { weekday: 1, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 2, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 3, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 4, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 5, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 6, closed: true, openMinute: null, closeMinute: null },
          { weekday: 7, closed: false, openMinute: 480, closeMinute: 1080 },
        ],
      })
      .expect(200);
    const parsed = TenantOperatingHoursResponseSchema.parse(replaced.body);
    expect(parsed.timezone).toBe('Africa/Addis_Ababa');
    expect(parsed.days).toHaveLength(7);
    expect(parsed.days.find((day) => day.weekday === 6)?.closed).toBe(true);

    await request(server)
      .put('/tenant/settings/operating-hours')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        days: [
          { weekday: 1, closed: false, openMinute: 1080, closeMinute: 480 },
          { weekday: 2, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 3, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 4, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 5, closed: false, openMinute: 480, closeMinute: 1080 },
          { weekday: 6, closed: true, openMinute: null, closeMinute: null },
          { weekday: 7, closed: false, openMinute: 480, closeMinute: 1080 },
        ],
      })
      .expect(400);
  });

  it('denies operating hours mutation to operations staff without act:settings', async () => {
    await request(server)
      .put('/tenant/settings/operating-hours')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          closed: false,
          openMinute: 480,
          closeMinute: 1080,
        })),
      })
      .expect(403);
  });

  it('requires authentication for every notification surface', async () => {
    await request(server).get('/tenant/notifications').expect(401);
    await request(server).get('/tenant/notifications/unread-count').expect(401);
    await request(server).get('/tenant/notification-preferences').expect(401);
    await request(server).get('/tenant/push-subscriptions').expect(401);
    await request(server).get('/tenant/settings/operating-hours').expect(401);
  });
});
