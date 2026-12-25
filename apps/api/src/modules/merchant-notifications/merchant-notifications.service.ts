import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ulid } from 'ulid';
import {
  EnrollPushSubscriptionRequestSchema,
  MerchantNotificationListQuerySchema,
  MerchantNotificationListResponseSchema,
  MerchantNotificationReadAllResponseSchema,
  MerchantNotificationReadResponseSchema,
  MerchantNotificationPreferencesSchema,
  MerchantPushSubscriptionListResponseSchema,
  MerchantUnreadCountResponseSchema,
  PushVapidKeyResponseSchema,
  UpdateMerchantNotificationPreferencesRequestSchema,
  type EnrollPushSubscriptionResponse,
  type MerchantNotificationItem,
  type MerchantNotificationListResponse,
  type MerchantNotificationPreferences,
  type MerchantPushSubscriptionListResponse,
  type MerchantUnreadCountResponse,
} from '@spareparts/contracts';

import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';
import { readWebPushConfig } from '../orders/order-events/notification-transports';

const LIST_DEFAULT_LIMIT = 20;

/**
 * Recipient-scoped merchant notification reads and device/preference writes.
 *
 * @remarks
 * - **Scope:** exactly the authenticated recipient's own rows. These are
 *   personal-data surfaces, not tenant resources: access requires an active
 *   tenant session but no order permission, and acting on orders remains
 *   permission-gated on the order endpoints.
 * - **Invariants:** read state never mutates order state; stale alerts render
 *   live order status joined at read time; push credentials never leave the
 *   server in any response.
 */
@Injectable()
export class MerchantNotificationsService {
  private readonly logger = new Logger(MerchantNotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private requireTenantRecipient(auth: AuthContext): { tenantId: string; accountId: string } {
    if (!auth.tenantId || !auth.accountId) {
      throw new ForbiddenException('An active tenant staff session is required');
    }
    return { tenantId: auth.tenantId, accountId: auth.accountId };
  }

  /** Reads one page of notification history with live order status. */
  async listNotifications(
    auth: AuthContext,
    query: unknown,
  ): Promise<MerchantNotificationListResponse> {
    const { tenantId, accountId } = this.requireTenantRecipient(auth);
    const parsed = MerchantNotificationListQuerySchema.parse(query ?? {});
    const limit = parsed.limit ?? LIST_DEFAULT_LIMIT;

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const rows = await tx.merchantNotificationEntry.findMany({
        where: {
          tenantId,
          recipientAccountId: accountId,
          ...(parsed.cursor ? { id: { lt: parsed.cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      const orderIds = [...new Set(page.map((row) => row.orderId))];
      const orders = orderIds.length
        ? await tx.order.findMany({
            where: { id: { in: orderIds }, tenantId },
            select: { id: true, status: true },
          })
        : [];
      const statusByOrder = new Map(orders.map((order) => [order.id, order.status]));
      const unreadCount = await tx.merchantNotificationEntry.count({
        where: { tenantId, recipientAccountId: accountId, readAt: null },
      });

      const items: MerchantNotificationItem[] = page.map((row) => ({
        id: row.id,
        kind: 'order_action_required' as const,
        title: row.title,
        body: row.body,
        reminderStage: row.reminderStage as MerchantNotificationItem['reminderStage'],
        orderId: row.orderId,
        orderStatus: (statusByOrder.get(row.orderId) ??
          null) as MerchantNotificationItem['orderStatus'],
        deepLink: `/orders/${row.orderId}`,
        readAt: row.readAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      }));

      return MerchantNotificationListResponseSchema.parse({
        items,
        nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
        unreadCount,
      });
    });
  }

  /** Reads the cheap unread badge count. */
  async unreadCount(auth: AuthContext): Promise<MerchantUnreadCountResponse> {
    const { tenantId, accountId } = this.requireTenantRecipient(auth);
    const unreadCount = await this.prisma.db.merchantNotificationEntry.count({
      where: { tenantId, recipientAccountId: accountId, readAt: null },
    });
    return MerchantUnreadCountResponseSchema.parse({ unreadCount });
  }

  /** Marks one entry read for its recipient. Read state never touches orders. */
  async markRead(auth: AuthContext, entryId: string) {
    const { tenantId, accountId } = this.requireTenantRecipient(auth);
    const updated = await this.prisma.db.merchantNotificationEntry.updateMany({
      where: { id: entryId, tenantId, recipientAccountId: accountId, readAt: null },
      data: { readAt: new Date() },
    });
    if (updated.count === 0) {
      const exists = await this.prisma.db.merchantNotificationEntry.findFirst({
        where: { id: entryId, tenantId, recipientAccountId: accountId },
        select: { readAt: true },
      });
      if (!exists) throw new NotFoundException('Notification entry not found');
      return MerchantNotificationReadResponseSchema.parse({
        id: entryId,
        readAt: exists.readAt?.toISOString() ?? new Date().toISOString(),
      });
    }
    return MerchantNotificationReadResponseSchema.parse({
      id: entryId,
      readAt: new Date().toISOString(),
    });
  }

  /** Marks every unread entry read for the recipient. */
  async markAllRead(auth: AuthContext) {
    const { tenantId, accountId } = this.requireTenantRecipient(auth);
    const updated = await this.prisma.db.merchantNotificationEntry.updateMany({
      where: { tenantId, recipientAccountId: accountId, readAt: null },
      data: { readAt: new Date() },
    });
    return MerchantNotificationReadAllResponseSchema.parse({ markedRead: updated.count });
  }

  /** Reads the recipient's preference row, lazily creating safe defaults. */
  async getPreferences(auth: AuthContext): Promise<MerchantNotificationPreferences> {
    const { accountId } = this.requireTenantRecipient(auth);
    const row = await this.ensurePreferenceRow(accountId);
    return MerchantNotificationPreferencesSchema.parse({
      pushEnabled: row.pushEnabled,
      remindersEnabled: row.remindersEnabled,
      escalationEnabled: row.escalationEnabled,
      smsFallbackEnabled: row.smsFallbackEnabled,
      smsPhone: row.smsPhone,
      marketingEnabled: row.marketingEnabled,
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  /** Applies a validated partial preference update for the recipient. */
  async updatePreferences(
    auth: AuthContext,
    body: unknown,
  ): Promise<MerchantNotificationPreferences> {
    const { accountId } = this.requireTenantRecipient(auth);
    const parsed = UpdateMerchantNotificationPreferencesRequestSchema.parse(body ?? {});
    await this.ensurePreferenceRow(accountId);

    const next = {
      pushEnabled: parsed.pushEnabled,
      remindersEnabled: parsed.remindersEnabled,
      escalationEnabled: parsed.escalationEnabled,
      smsFallbackEnabled: parsed.smsFallbackEnabled,
      smsPhone: parsed.smsPhone,
      marketingEnabled: parsed.marketingEnabled,
    };
    const defined = Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined),
    );
    const current = await this.prisma.db.merchantNotificationPreference.findUniqueOrThrow({
      where: { accountId },
    });
    const mergedSmsEnabled = parsed.smsFallbackEnabled ?? current.smsFallbackEnabled;
    const mergedPhone = parsed.smsPhone !== undefined ? parsed.smsPhone : current.smsPhone;
    if (mergedSmsEnabled && !mergedPhone) {
      throw new BadRequestException('SMS fallback requires a phone number');
    }

    const row = await this.prisma.db.merchantNotificationPreference.update({
      where: { accountId },
      data: defined,
    });
    return MerchantNotificationPreferencesSchema.parse({
      pushEnabled: row.pushEnabled,
      remindersEnabled: row.remindersEnabled,
      escalationEnabled: row.escalationEnabled,
      smsFallbackEnabled: row.smsFallbackEnabled,
      smsPhone: row.smsPhone,
      marketingEnabled: row.marketingEnabled,
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  private async ensurePreferenceRow(accountId: string) {
    const existing = await this.prisma.db.merchantNotificationPreference.findUnique({
      where: { accountId },
    });
    if (existing) return existing;
    try {
      return await this.prisma.db.merchantNotificationPreference.create({
        data: { accountId },
      });
    } catch {
      // Concurrent first access: the row now exists.
      return await this.prisma.db.merchantNotificationPreference.findUniqueOrThrow({
        where: { accountId },
      });
    }
  }

  /** Exposes the public VAPID key for subscription creation. Never the private key. */
  async getVapidPublicKey() {
    const config = readWebPushConfig();
    return PushVapidKeyResponseSchema.parse({
      publicKey: config.enabled ? config.publicKey : '',
      enabled: config.enabled,
    });
  }

  /** Lists the recipient's own device rows without any credential material. */
  async listPushSubscriptions(auth: AuthContext): Promise<MerchantPushSubscriptionListResponse> {
    const { accountId } = this.requireTenantRecipient(auth);
    const rows = await this.prisma.db.merchantPushSubscription.findMany({
      where: { accountId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return MerchantPushSubscriptionListResponseSchema.parse({
      items: rows.map((row) => ({
        id: row.id,
        deviceLabel: row.deviceLabel,
        userAgent: row.userAgent?.slice(0, 300) ?? null,
        disabledAt: row.disabledAt?.toISOString() ?? null,
        disableReason: row.disableReason,
        expirationTime: row.expirationTime?.toISOString() ?? null,
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  }

  /**
   * Enrolls or reassigns a browser push subscription through the
   * bootstrap-owned database function.
   *
   * @remarks The function validates the tenant actor boundary at the database
   * layer and performs shared-device reassignment atomically; keys and the
   * endpoint never appear in any response or log.
   */
  async enrollPushSubscription(
    auth: AuthContext,
    body: unknown,
    userAgent: string | undefined,
  ): Promise<EnrollPushSubscriptionResponse> {
    this.requireTenantRecipient(auth);
    const parsed = EnrollPushSubscriptionRequestSchema.parse(body ?? {});
    const id = ulid();
    // The bootstrap-owned enrollment function resolves the calling account
    // and tenant strictly from session actor state, so it must run inside
    // the actor-context RLS transaction boundary like every other write on
    // recipient-scoped rows.
    const enrolled = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as typeof this.prisma.db;
        const rows = await tx.$queryRaw<Array<{ enroll: string }>>`
          SELECT app.enroll_push_subscription(
            ${id},
            ${parsed.endpoint},
            ${parsed.keys.p256dh},
            ${parsed.keys.auth},
            ${parsed.deviceLabel ?? null},
            ${parsed.expirationTime ? new Date(parsed.expirationTime) : null}
          ) AS enroll
        `;
        const enrolledId = rows[0]?.enroll;
        if (!enrolledId) {
          throw new BadRequestException('Push subscription enrollment failed');
        }
        if (userAgent) {
          await tx.merchantPushSubscription.updateMany({
            where: { id: enrolledId },
            data: { userAgent: userAgent.slice(0, 300) },
          });
        }
        return enrolledId;
      },
    );
    return { id: enrolled };
  }

  /**
   * Removes the recipient's row for one browser endpoint during sign-out.
   *
   * @remarks The browser holds exactly one subscription slot per origin, so
   * the endpoint identifies the device unambiguously. Endpoint material is
   * never echoed back.
   */
  async unsubscribePushEndpoint(auth: AuthContext, body: unknown) {
    const { accountId } = this.requireTenantRecipient(auth);
    const endpoint =
      body &&
      typeof body === 'object' &&
      typeof (body as { endpoint?: unknown }).endpoint === 'string'
        ? ((body as { endpoint: string }).endpoint ?? '').slice(0, 2000)
        : '';
    if (!endpoint.startsWith('https://')) {
      throw new BadRequestException('A valid push endpoint is required');
    }
    const deleted = await this.prisma.db.merchantPushSubscription.deleteMany({
      where: { endpoint, accountId },
    });
    return { deleted: deleted.count > 0 };
  }

  /** Removes one of the recipient's own device rows. */
  async deletePushSubscription(auth: AuthContext, subscriptionId: string) {
    const { accountId } = this.requireTenantRecipient(auth);
    const deleted = await this.prisma.db.merchantPushSubscription.deleteMany({
      where: { id: subscriptionId, accountId },
    });
    if (deleted.count === 0) {
      throw new NotFoundException('Push subscription not found');
    }
    return { deleted: true as const };
  }
}
