import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { OrderRepository } from './repositories/order.repository';
import { ORDER_RESERVATION_HOLD_MS } from '../../policy/operational-policies';

const SWEEP_BATCH_LIMIT = 50;

/**
 * Cancels abandoned pending orders whose checkout reservations have expired.
 *
 * Checkout reservations backing unconfirmed orders carry an expiry
 * (ORDER_RESERVATION_HOLD_MS). Without a sweep they would hold stock forever.
 * Each expired reservation is traced to its order; orders still pending are
 * cancelled through the same atomic guarded path as explicit cancellation,
 * releasing the stock backing in the same transaction. Confirmed orders are
 * never touched — merchant confirmation is the commitment that takes the
 * order out of the abandonment path, and the guarded cancellation fails
 * closed if a confirmation races the sweep.
 */
@Injectable()
export class OrderReservationExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderReservationExpiryScheduler.name);
  private timer: NodeJS.Timeout | undefined;
  private initialTimer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderRepository: OrderRepository,
  ) {}

  onModuleInit(): void {
    if (!this.isEnabled()) {
      this.logger.log('Order reservation expiry sweep disabled');
      return;
    }
    const intervalSeconds = this.positiveIntegerEnv(
      'ORDER_RESERVATION_EXPIRY_INTERVAL_SECONDS',
      300,
    );
    const initialDelaySeconds = this.positiveIntegerEnv(
      'ORDER_RESERVATION_EXPIRY_INITIAL_DELAY_SECONDS',
      60,
    );
    this.timer = setInterval(() => {
      void this.runScheduledPass();
    }, intervalSeconds * 1000);
    this.timer.unref();
    this.initialTimer = setTimeout(() => {
      void this.runScheduledPass();
    }, initialDelaySeconds * 1000);
    this.initialTimer.unref();
    this.logger.log('Order reservation expiry sweep enabled', {
      intervalSeconds,
      initialDelaySeconds,
    });
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
  }

  /** Runs one coordinated expiry pass under the distributed advisory lock. */
  async runScheduledPass(): Promise<{ cancelled: string[] } | undefined> {
    if (this.running) {
      this.logger.warn('Skipping expiry tick because the local worker is still running');
      return undefined;
    }
    this.running = true;
    try {
      return await this.runExpiryPass();
    } catch (error) {
      this.logger.error('Order reservation expiry pass failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    } finally {
      this.running = false;
    }
  }

  /**
   * Runs one expiry pass. Concurrency safety does not depend on an advisory
   * lock: every candidate cancellation commits only through the guarded
   * status write inside the cancellation transaction, so concurrent workers
   * racing the same order produce exactly one success while the loser fails
   * closed and skips. A transaction-scoped advisory lock cannot span the
   * independent per-order transactions of the pass and is deliberately not
   * used.
   */
  async runExpiryPass(): Promise<{ cancelled: string[] }> {
    const context = {
      accountId: 'order-reservation-expiry-scheduler',
      scope: 'system',
      identityId: 'order-reservation-expiry-scheduler',
      isInternalSystem: true as const,
      systemType: 'cron' as const,
      reason: 'automatic expiry of abandoned unconfirmed order reservations',
    };

    return AuthContextManager.withContext(context, async () => {
      // Candidate scan inside the system context: expired, still-active,
      // order-purpose reservations. Bounded per pass; the next pass continues.
      const expired = await this.prisma.db.inventoryReservation.findMany({
        where: {
          status: 'active',
          purpose: 'order',
          OR: [
            { expiresAt: { lt: new Date() } },
            // Rows written before the expiry design carry no expiry marker.
            // Interpreting the standard hold from creation keeps them inside
            // the same abandonment policy; a null timestamp must never be a
            // permanent exemption, or legacy stock leaks forever.
            {
              expiresAt: null,
              createdAt: { lt: new Date(Date.now() - ORDER_RESERVATION_HOLD_MS) },
            },
          ],
        },
        select: { referenceId: true },
        take: SWEEP_BATCH_LIMIT,
      });

      const orderItemIds = expired
        .map((row) => row.referenceId)
        .filter((value): value is string => typeof value === 'string' && value.length > 0);
      if (orderItemIds.length === 0) return { cancelled: [] };

      const orderItems = await this.prisma.db.orderItem.findMany({
        where: { id: { in: orderItemIds } },
        select: { orderId: true },
      });
      const orderIds = [...new Set(orderItems.map((item) => item.orderId))];

      const orders = await this.prisma.db.order.findMany({
        where: { id: { in: orderIds }, status: 'pending' },
        select: { id: true, tenantId: true, customerId: true },
      });

      const cancelled: string[] = [];
      for (const order of orders) {
        try {
          await this.orderRepository.cancelOrderAndReleaseReservations({
            orderId: order.id,
            tenantId: order.tenantId,
            customerId: order.customerId,
            newStatus: 'cancelled',
            changedBy: 'order-reservation-expiry-scheduler',
            actorType: 'system',
            reason: 'Checkout reservation expired before merchant confirmation',
            requireStatus: 'pending',
          });
          cancelled.push(order.id);
          this.logger.log('Cancelled abandoned pending order after reservation expiry', {
            orderId: order.id,
          });
        } catch (error) {
          // Concurrent confirmation, prior cancellation, or release conflicts
          // all fail closed here; the order is simply skipped this pass.
          this.logger.log('Skipped order during expiry sweep', {
            orderId: order.id,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { cancelled };
    });
  }

  private isEnabled(): boolean {
    const configured = process.env.ORDER_RESERVATION_EXPIRY_SWEEP_ENABLED;
    if (configured !== undefined) return configured.toLowerCase() === 'true';
    return process.env.NODE_ENV === 'production';
  }

  private positiveIntegerEnv(name: string, fallback: number): number {
    const raw = process.env[name];
    if (!raw) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
