import type { Prisma, PrismaClient } from '@prisma/client';
import { ulid } from 'ulid';

import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { OrderRepository } from '../repositories/order.repository';
import { cartQuoteFingerprint } from '../services/order-totals';

export const ORDER_EVENT_TEST_ADDRESS = {
  fullName: 'Integration Buyer',
  phoneNumber: '+251911234567',
  region: 'Addis Ababa',
  city: 'Addis Ababa',
  subCity: 'Bole',
  woreda: '03',
  streetAddress: 'Integration Street',
};

export function createPrivilegedOrderRepository(admin: PrismaClient): OrderRepository {
  return new OrderRepository({
    db: admin,
    // Fixture writes use the privileged database principal only to construct
    // diverse orders quickly. They still carry an explicit system actor into
    // the transaction so the event trigger exercises its real actor boundary;
    // dedicated outbox tests separately cover restricted customer/tenant actors.
    getAuthContext: () =>
      AuthContextManager.getContext() ?? {
        accountId: 'order-event-test-system',
        identityId: 'order-event-test-system',
        scope: 'system',
        isInternalSystem: true as const,
        systemType: 'cron' as const,
        reason: 'order event integration fixture control',
      },
  } as unknown as ConstructorParameters<typeof OrderRepository>[0]);
}

export async function seedAuthorizedOrderStaff(admin: PrismaClient, tenantId: string) {
  const identityId = ulid();
  const accountId = ulid();
  await admin.identity.create({
    data: { id: identityId, email: `staff-${identityId.toLowerCase()}@example.test` },
  });
  await admin.account.create({
    data: {
      id: accountId,
      identityId,
      scopeCode: 'tenant',
      tenantId,
      accountStatusCode: 'active',
    },
  });
  await admin.permission.upsert({
    where: { code_scopeCode: { code: 'act:orders', scopeCode: 'tenant' } },
    update: {},
    create: {
      code: 'act:orders',
      scopeCode: 'tenant',
      action: 'act',
      description: 'Act on tenant orders',
    },
  });
  await admin.role.upsert({
    where: { code: 'tenant_owner' },
    update: {},
    create: { code: 'tenant_owner', scopeCode: 'tenant', name: 'Tenant owner' },
  });
  await admin.rolePermission.upsert({
    where: {
      roleCode_permissionCode_permissionScopeCode: {
        roleCode: 'tenant_owner',
        permissionCode: 'act:orders',
        permissionScopeCode: 'tenant',
      },
    },
    update: {},
    create: {
      id: `rp-test-${ulid().toLowerCase()}`,
      roleCode: 'tenant_owner',
      permissionCode: 'act:orders',
      permissionScopeCode: 'tenant',
    },
  });
  await admin.accountRole.create({
    data: { id: ulid(), accountId, roleCode: 'tenant_owner', assignedBy: accountId },
  });
  return { identityId, accountId };
}

export async function seedOrderWithEvent(admin: PrismaClient, repository: OrderRepository) {
  const tenantId = ulid();
  const customerId = ulid();
  const variantId = ulid();
  const cartId = ulid();
  await admin.tenant.create({ data: { id: tenantId, name: 'Delivery Tenant' } });
  await admin.inventoryItem.create({
    data: {
      id: ulid(),
      tenantId,
      catalogVariantId: variantId,
      onHandQuantity: 5,
      reservedQuantity: 0,
      allocatedQuantity: 0,
      isActive: true,
      isSellable: true,
    },
  });
  await admin.cart.create({
    data: {
      id: cartId,
      customerId,
      tenantId,
      status: 'active',
      currency: 'ETB',
      subtotalAmount: '100.00',
      totalItems: 1,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  await admin.cartItem.create({
    data: {
      id: ulid(),
      cartId,
      customerId,
      tenantId,
      catalogVariantId: variantId,
      quantity: 1,
      observedUnitPrice: '100.00',
      lineTotal: '100.00',
      productName: 'Brake pads',
      variantName: 'Standard',
      priceCapturedAt: new Date(),
    },
  });
  const items = await admin.cartItem.findMany({ where: { cartId } });
  const order = await repository.createOrderFromCart({
    cartId,
    customerId,
    tenantId,
    shippingAddress: ORDER_EVENT_TEST_ADDRESS,
    billingAddress: ORDER_EVENT_TEST_ADDRESS,
    quoteFingerprint: cartQuoteFingerprint({
      cartId,
      tenantId,
      items: items.map((item) => ({
        id: item.id,
        variantId: item.catalogVariantId,
        quantity: item.quantity,
        unitPrice: item.observedUnitPrice,
      })),
    }),
  });
  return { tenantId, customerId, order };
}

type OrderEventTestActor = {
  scope: 'tenant' | 'platform' | 'system' | 'customer';
  accountId: string;
  tenantId?: string;
};

function actorContext(actor: OrderEventTestActor) {
  return {
    accountId: actor.accountId,
    scope: actor.scope,
    identityId: actor.accountId,
    tenantId: actor.tenantId,
    ...(actor.scope === 'system'
      ? {
          isInternalSystem: true as const,
          systemType: 'cron' as const,
          reason: 'order event integration fixture control',
        }
      : {}),
  };
}

export async function withOrderEventActorContext<T>(
  actor: OrderEventTestActor,
  operation: () => Promise<T>,
): Promise<T> {
  return AuthContextManager.withContext(actorContext(actor), operation);
}

export async function withOrderEventActorTransaction<T>(
  client: PrismaClient,
  actor: OrderEventTestActor,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return withOrderEventActorContext(actor, async () =>
    AuthContextManager.withRlsTransaction(client, async (txUnknown) =>
      operation(txUnknown as Prisma.TransactionClient),
    ),
  );
}

export async function truncateOrderEventFixtureTables(admin: PrismaClient): Promise<void> {
  await admin.$executeRawUnsafe(`
    TRUNCATE TABLE
      platform_audit_events,
      order_confirmation_decisions,
      tenant_confirmation_preferences,
      merchant_notification_entries,
      merchant_push_subscriptions,
      merchant_notification_preferences,
      tenant_operating_hours,
      notification_events,
      order_event_deliveries,
      order_events,
      order_event_worker_heartbeats,
      order_status_history,
      order_items,
      orders,
      cart_status_history,
      cart_items,
      carts,
      stock_movements,
      inventory_reservations,
      inventory_items,
      "Tenant"
    RESTART IDENTITY CASCADE
  `);
}
