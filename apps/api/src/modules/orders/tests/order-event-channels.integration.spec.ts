import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';

import { MetricsHooks } from '../../../infrastructure/observability';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { OrderEventDeliveryService } from '../order-events/order-event-delivery.service';
import { MerchantInboxWriter } from '../order-events/merchant-inbox-writer';
import type {
  PushSendInput,
  PushTransport,
  SmsSendInput,
  SmsTransport,
} from '../order-events/notification-transports';
import { PushTransportError } from '../order-events/notification-transports';
import {
  createPrivilegedOrderRepository,
  seedOrderWithEvent,
  truncateOrderEventFixtureTables,
  withOrderEventActorTransaction,
} from './order-event-test-support';

const ADMIN_DATABASE_URL = process.env.SEED_DATABASE_URL ?? process.env.TEST_DATABASE_URL;

class RecordingPushTransport implements PushTransport {
  sends: PushSendInput[] = [];
  behavior: 'accept' | 'gone' | 'transient' = 'accept';

  async send(input: PushSendInput) {
    this.sends.push(input);
    if (this.behavior === 'gone') throw new PushTransportError('gone', 410);
    if (this.behavior === 'transient') throw new PushTransportError('server error', 500);
    return { providerRef: `test-push-ref:${this.sends.length}` };
  }
}

class RecordingSmsTransport implements SmsTransport {
  sends: SmsSendInput[] = [];

  async send(input: SmsSendInput) {
    this.sends.push(input);
    return { providerRef: `fake-sms:${input.deliveryId}`, costAmount: '0.50', costCurrency: 'ETB' };
  }
}

function pushConfig() {
  return {
    enabled: true,
    publicKey: 'test-public',
    privateKey: 'test-private',
    subject: 'mailto:test@example.test',
    ttlSeconds: 1800,
    timeoutMs: 5000,
  };
}

function smsConfig(limit = 20) {
  return {
    enabled: true,
    provider: 'fake' as const,
    tenantDailyLimit: limit,
    costPerMessage: '0.50',
    costCurrency: 'ETB',
  };
}

async function seedRoleStaff(
  admin: PrismaClient,
  tenantId: string,
  roleCode: 'tenant_owner' | 'tenant_operations',
) {
  const identityId = ulid();
  const accountId = ulid();
  await admin.identity.create({
    data: { id: identityId, email: `staff-${identityId.toLowerCase()}@example.test` },
  });
  await admin.account.create({
    data: { id: accountId, identityId, scopeCode: 'tenant', tenantId, accountStatusCode: 'active' },
  });
  await admin.permission.upsert({
    where: { code_scopeCode: { code: 'act:orders', scopeCode: 'tenant' } },
    update: {},
    create: { code: 'act:orders', scopeCode: 'tenant', action: 'act', description: 'Act' },
  });
  await admin.role.upsert({
    where: { code: roleCode },
    update: {},
    create: { code: roleCode, scopeCode: 'tenant', name: roleCode },
  });
  await admin.rolePermission.upsert({
    where: {
      roleCode_permissionCode_permissionScopeCode: {
        roleCode,
        permissionCode: 'act:orders',
        permissionScopeCode: 'tenant',
      },
    },
    update: {},
    create: {
      id: `rp-${ulid().toLowerCase()}`,
      roleCode,
      permissionCode: 'act:orders',
      permissionScopeCode: 'tenant',
    },
  });
  await admin.accountRole.create({
    data: { id: ulid(), accountId, roleCode, assignedBy: accountId },
  });
  return { identityId, accountId };
}

async function enrollSubscription(
  admin: PrismaClient,
  input: { accountId: string; endpoint?: string },
) {
  const id = ulid();
  const endpoint = input.endpoint ?? `https://push.example.test/${ulid()}`;
  const account = await admin.account.findUniqueOrThrow({ where: { id: input.accountId } });
  await AuthContextManager.withContext(
    {
      accountId: input.accountId,
      identityId: 'enroll-test',
      scope: 'tenant',
      tenantId: account.tenantId as string,
    } as never,
    async () => {
      await AuthContextManager.withRlsTransaction(admin, async (txUnknown) => {
        const tx = txUnknown as PrismaClient;
        await tx.$executeRaw`
          SELECT app.enroll_push_subscription(
            ${id}, ${endpoint}, ${'test-p256dh-key-material'}, ${'test-auth-secret'},
            ${'Test device'}, NULL
          )
        `;
      });
    },
  );
  return { id, endpoint };
}

describe('order event channel fan-out and interruption execution', () => {
  let admin: PrismaClient;

  beforeAll(async () => {
    admin = createPrismaClient(ADMIN_DATABASE_URL as string);
    await admin.$connect();
  });

  afterAll(async () => {
    await admin.$disconnect();
  });

  beforeEach(async () => {
    await truncateOrderEventFixtureTables(admin);
  });

  function buildService(input?: {
    push?: RecordingPushTransport | null;
    sms?: RecordingSmsTransport | null;
    smsLimit?: number;
  }) {
    const push = input && 'push' in input ? input.push : new RecordingPushTransport();
    const sms = input && 'sms' in input ? input.sms : null;
    return {
      push: push ?? null,
      sms: sms ?? null,
      service: new OrderEventDeliveryService(
        { db: admin } as never,
        new MetricsHooks(),
        new MerchantInboxWriter(),
        pushConfig(),
        push ?? null,
        smsConfig(input?.smsLimit),
        sms ?? null,
      ),
    };
  }

  async function runWorkerUntilIdle(service: OrderEventDeliveryService, passes = 6) {
    for (let index = 0; index < passes; index += 1) {
      const result = await service.runWorkerPass({ workerId: `test-${ulid()}`, batchSize: 50 });
      if (result.fanout === 0 && result.claimed === 0) break;
    }
  }

  async function ageDueWork(tenantId: string) {
    await admin.$executeRaw`
      UPDATE order_event_deliveries
      SET next_attempt_at = NOW() - INTERVAL '1 minute'
      WHERE tenant_id = ${tenantId}
        AND completed_at IS NULL
    `;
  }

  it('fans out inbox and push rows per stage for a frontline recipient, sms only for opted escalation', async () => {
    const { service } = buildService({ sms: new RecordingSmsTransport() });
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const frontline = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    await enrollSubscription(admin, { accountId: frontline.accountId });
    await admin.merchantNotificationPreference.create({
      data: {
        accountId: frontline.accountId,
        smsFallbackEnabled: true,
        smsPhone: '+251911000001',
      },
    });

    const fanout = await service.fanoutPendingEvents(10);
    expect(fanout).toBe(1);

    const rows = await admin.orderEventDelivery.findMany({
      where: { tenantId: seeded.tenantId, recipientAccountId: frontline.accountId },
    });
    const keys = rows.map((row) => `${row.channel}:${row.reminderStage}`).sort();
    expect(keys).toEqual(
      [
        'merchant_inbox:escalation',
        'merchant_inbox:initial',
        'merchant_inbox:reminder',
        'sms:escalation',
        'web_push:escalation',
        'web_push:initial',
        'web_push:reminder',
      ].sort(),
    );
  });

  it('routes initial to frontline staff and escalation to alternate senior staff', async () => {
    const { service } = buildService();
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const frontline = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    const senior = await seedRoleStaff(admin, seeded.tenantId, 'tenant_owner');

    await service.fanoutPendingEvents(10);

    const rows = await admin.orderEventDelivery.findMany({
      where: { tenantId: seeded.tenantId, channel: 'merchant_inbox' },
    });
    const initialRecipients = rows
      .filter((row) => row.reminderStage === 'initial')
      .map((row) => row.recipientAccountId);
    const escalationRecipients = rows
      .filter((row) => row.reminderStage === 'escalation')
      .map((row) => row.recipientAccountId);
    expect(initialRecipients).toEqual([frontline.accountId]);
    expect(escalationRecipients).toEqual([senior.accountId]);
  });

  it('falls back to the full pool when only senior staff exist', async () => {
    const { service } = buildService();
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const senior = await seedRoleStaff(admin, seeded.tenantId, 'tenant_owner');

    await service.fanoutPendingEvents(10);

    const rows = await admin.orderEventDelivery.findMany({
      where: { tenantId: seeded.tenantId, channel: 'merchant_inbox' },
    });
    const initialRecipients = rows
      .filter((row) => row.reminderStage === 'initial')
      .map((row) => row.recipientAccountId);
    expect(initialRecipients).toEqual([senior.accountId]);
    // The senior is also re-alerted at escalation: dropping escalation in a
    // one-person shop would silently lose the urgency signal.
    const escalationRecipients = rows
      .filter((row) => row.reminderStage === 'escalation')
      .map((row) => row.recipientAccountId);
    expect(escalationRecipients).toEqual([senior.accountId]);
  });

  it('shifts interruption rows into opening hours but never delays inbox history', async () => {
    const { service } = buildService();
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const staff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    await enrollSubscription(admin, { accountId: staff.accountId });

    // Closed every weekday: every interruption shifts forward while inbox
    // rows stay at their raw offsets.
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      await admin.tenantOperatingHours.create({
        data: { tenantId: seeded.tenantId, weekday, closed: true },
      });
    }

    await service.fanoutPendingEvents(10);

    const rows = await admin.orderEventDelivery.findMany({
      where: { tenantId: seeded.tenantId },
    });
    const event = await admin.orderEvent.findFirstOrThrow({
      where: { tenantId: seeded.tenantId },
    });
    for (const row of rows.filter((entry) => entry.channel === 'merchant_inbox')) {
      const expectedOffset =
        row.reminderStage === 'initial' ? 0 : row.reminderStage === 'reminder' ? 300_000 : 900_000;
      expect(row.scheduledAt.getTime() - event.occurredAt.getTime()).toBe(expectedOffset);
    }
    const pushRows = rows.filter((entry) => entry.channel === 'web_push');
    expect(pushRows.length).toBeGreaterThan(0);
    for (const row of pushRows) {
      // An all-closed configuration exhausts the eight-day scan and falls
      // back to the unshifted candidate rather than dropping the alert.
      expect(row.scheduledAt.getTime()).toBeGreaterThanOrEqual(event.occurredAt.getTime());
    }
  });

  it('delivers push exactly once per account row with per-device fanout and acceptance evidence', async () => {
    const recording = new RecordingPushTransport();
    const { service } = buildService({ push: recording });
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const staff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    await enrollSubscription(admin, { accountId: staff.accountId });
    await enrollSubscription(admin, { accountId: staff.accountId });

    await service.fanoutPendingEvents(10);
    await runWorkerUntilIdle(service);

    const pushDeliveries = await admin.orderEventDelivery.findMany({
      where: { tenantId: seeded.tenantId, channel: 'web_push', reminderStage: 'initial' },
    });
    expect(pushDeliveries).toHaveLength(1);
    expect(pushDeliveries[0]?.status).toBe('delivered');
    expect(pushDeliveries[0]?.outcome).toBe('push_accepted');
    expect(pushDeliveries[0]?.providerMessageRef).toContain('test-push-ref');
    // Both enrolled devices received the same alert.
    const initialSends = recording.sends.filter((send) =>
      send.payload.includes('New order needs confirmation'),
    );
    expect(initialSends).toHaveLength(2);
    const payload = JSON.parse(initialSends[0]!.payload) as {
      body: string;
      data: { url: string };
    };
    expect(payload.body).not.toContain('Integration Buyer');
    expect(payload.data.url).toMatch(/^\/orders\//);
  });

  it('invalidates gone endpoints and completes push_unreachable when no device remains', async () => {
    const recording = new RecordingPushTransport();
    recording.behavior = 'gone';
    const { service } = buildService({ push: recording });
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const staff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    const subscription = await enrollSubscription(admin, { accountId: staff.accountId });

    await service.fanoutPendingEvents(10);
    await runWorkerUntilIdle(service);

    const delivery = await admin.orderEventDelivery.findFirstOrThrow({
      where: { tenantId: seeded.tenantId, channel: 'web_push', reminderStage: 'initial' },
    });
    expect(delivery.status).toBe('suppressed');
    expect(delivery.outcome).toBe('push_unreachable');
    const row = await admin.merchantPushSubscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(row.disabledAt).not.toBeNull();
    expect(row.disableReason).toBe('endpoint_gone');
  });

  it('suppresses push completion as no_active_subscription without device enrollment', async () => {
    const { service } = buildService();
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');

    await service.fanoutPendingEvents(10);
    await runWorkerUntilIdle(service);

    const delivery = await admin.orderEventDelivery.findFirstOrThrow({
      where: { tenantId: seeded.tenantId, channel: 'web_push', reminderStage: 'initial' },
    });
    expect(delivery.status).toBe('suppressed');
    expect(delivery.outcome).toBe('no_active_subscription');
  });

  it('creates no reminder or escalation rows for muted recipients and still delivers initial', async () => {
    const { service } = buildService();
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const staff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    await admin.merchantNotificationPreference.create({
      data: { accountId: staff.accountId, remindersEnabled: false, escalationEnabled: false },
    });

    await service.fanoutPendingEvents(10);

    const rows = await admin.orderEventDelivery.findMany({
      where: { tenantId: seeded.tenantId, recipientAccountId: staff.accountId },
    });
    expect(rows.map((row) => row.reminderStage).sort()).toEqual(['initial', 'initial']);
  });

  it('sends escalation sms through the fake provider with cost evidence in one transaction', async () => {
    const recording = new RecordingSmsTransport();
    const { service } = buildService({ sms: recording });
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const staff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    await admin.merchantNotificationPreference.create({
      data: {
        accountId: staff.accountId,
        smsFallbackEnabled: true,
        smsPhone: '+251911000002',
      },
    });

    await service.fanoutPendingEvents(10);
    await ageDueWork(seeded.tenantId);
    await runWorkerUntilIdle(service, 8);

    const smsDelivery = await admin.orderEventDelivery.findFirstOrThrow({
      where: { tenantId: seeded.tenantId, channel: 'sms' },
    });
    expect(smsDelivery.reminderStage).toBe('escalation');
    expect(smsDelivery.status).toBe('delivered');
    expect(smsDelivery.outcome).toBe('sms_accepted');
    expect(recording.sends).toHaveLength(1);
    expect(recording.sends[0]?.phone).toBe('+251911000002');
    expect(recording.sends[0]?.message).not.toContain('Integration Buyer');

    const ledger = await admin.notificationEvent.findFirstOrThrow({
      where: { channel: 'sms', recipient: '+251911000002' },
    });
    expect(ledger.costAmount?.toString()).toBe('0.5');
    expect(ledger.costCurrency).toBe('ETB');
    expect(ledger.status).toBe('accepted');
  });

  it('suppresses escalation sms when the tenant rolling daily cap is exhausted', async () => {
    const recording = new RecordingSmsTransport();
    const { service } = buildService({ sms: recording, smsLimit: 1 });
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const staff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    await admin.merchantNotificationPreference.create({
      data: {
        accountId: staff.accountId,
        smsFallbackEnabled: true,
        smsPhone: '+251911000003',
      },
    });

    // Pre-exhaust the rolling cap with a completed sms delivery belonging to
    // a second operations staff member on the same event. The per-tenant cap
    // counts recipients together, and the unique delivery identity for the
    // primary recipient's escalation row is unaffected.
    const otherStaff = await seedRoleStaff(admin, seeded.tenantId, 'tenant_operations');
    const currentEvent = await admin.orderEvent.findFirstOrThrow({
      where: { tenantId: seeded.tenantId },
    });
    const prefillId = ulid();
    await withOrderEventActorTransaction(
      admin,
      { scope: 'system', accountId: 'cap-fixture' },
      async (tx) => {
        await tx.orderEventDelivery.create({
          data: {
            id: prefillId,
            eventId: currentEvent.id,
            tenantId: seeded.tenantId,
            orderId: currentEvent.aggregateId,
            recipientAccountId: otherStaff.accountId,
            channel: 'sms',
            reminderStage: 'escalation',
            status: 'pending',
            scheduledAt: new Date(),
            nextAttemptAt: new Date(),
            updatedAt: new Date(),
          },
        });
        await tx.orderEventDelivery.updateMany({
          where: { id: prefillId },
          data: { status: 'delivered', completedAt: new Date(), outcome: 'sms_accepted' },
        });
      },
    );

    await service.fanoutPendingEvents(10);
    await ageDueWork(seeded.tenantId);
    await runWorkerUntilIdle(service, 8);

    const rows = await admin.orderEventDelivery.findMany({
      where: {
        tenantId: seeded.tenantId,
        channel: 'sms',
        recipientAccountId: staff.accountId,
        outcome: { not: 'sms_accepted' },
      },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.outcome).toBe('sms_cap_exceeded');
    expect(recording.sends).toHaveLength(0);
  });

  it('reassigns a shared-device endpoint to the most recent enrolling account', async () => {
    const tenantId = ulid();
    await admin.tenant.create({ data: { id: tenantId, name: 'Shared Device Tenant' } });
    const first = await seedRoleStaff(admin, tenantId, 'tenant_operations');
    const second = await seedRoleStaff(admin, tenantId, 'tenant_owner');
    const sharedEndpoint = `https://push.example.test/shared-${ulid()}`;

    const enrollment = await enrollSubscription(admin, {
      accountId: first.accountId,
      endpoint: sharedEndpoint,
    });
    await enrollSubscription(admin, { accountId: second.accountId, endpoint: sharedEndpoint });

    const rows = await admin.merchantPushSubscription.findMany({
      where: { endpoint: sharedEndpoint },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.accountId).toBe(second.accountId);
    expect(rows[0]?.id).toBe(enrollment.id);
    expect(rows[0]?.disabledAt).toBeNull();
  });
});
