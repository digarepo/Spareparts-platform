import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { hostname } from 'node:os';
import { ulid } from 'ulid';

import {
  OrderEventDeliveryService,
  orderEventDiagnosticReference,
  type OrderEventWorkerPassResult,
} from './order-event-delivery.service';

function positiveIntegerEnv(name: string, fallback: number, maximum: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(maximum, value);
}

function enabledByEnvironment(): boolean {
  const configured = process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED;
  if (configured !== undefined) {
    return ['1', 'true', 'yes', 'on'].includes(configured.toLowerCase());
  }
  return process.env.NODE_ENV === 'production';
}

/**
 * Host adapter for the durable order-event worker.
 *
 * This intentionally uses the existing in-process scheduler host rather than
 * introducing a broker or an undeployed worker service. PostgreSQL remains
 * authoritative; SKIP LOCKED claims and token fencing make parallel instances
 * safe, while this guard only prevents overlap inside one process.
 */
@Injectable()
export class OrderEventDeliveryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderEventDeliveryScheduler.name);
  private readonly workerId =
    process.env.ORDER_EVENT_DELIVERY_WORKER_ID ??
    `order-event-delivery-${hostname()}-${process.pid}-${ulid().slice(-6).toLowerCase()}`;
  private timer?: NodeJS.Timeout;
  private initialTimer?: NodeJS.Timeout;
  private running = false;
  private inFlight?: Promise<OrderEventWorkerPassResult | undefined>;
  private stopping = false;

  constructor(private readonly worker: OrderEventDeliveryService) {}

  onModuleInit(): void {
    if (!enabledByEnvironment()) {
      this.logger.log('Order event delivery worker disabled by environment');
      return;
    }
    const intervalMs = positiveIntegerEnv('ORDER_EVENT_DELIVERY_WORKER_INTERVAL_MS', 1_000, 60_000);
    const initialDelayMs = positiveIntegerEnv(
      'ORDER_EVENT_DELIVERY_WORKER_INITIAL_DELAY_MS',
      1_000,
      60_000,
    );
    this.timer = setInterval(() => {
      void this.runScheduledPass();
    }, intervalMs);
    this.timer.unref();
    this.initialTimer = setTimeout(() => {
      void this.runScheduledPass();
    }, initialDelayMs);
    this.initialTimer.unref();
    this.logger.log('Order event delivery worker enabled', { intervalMs, initialDelayMs });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
    // Graceful shutdown: no new passes start, and an in-flight pass is
    // awaited briefly so its completions commit before the process exits.
    // Anything still unfinished after the wait is recovered through normal
    // lease expiry, exactly as a crash would be.
    if (this.inFlight) {
      await Promise.race([
        this.inFlight,
        new Promise((resolve) => setTimeout(resolve, 10_000)),
      ]).catch(() => undefined);
    }
    await this.worker.markWorkerStopped(this.workerId).catch((error) => {
      this.logger.warn('Could not mark order event worker stopped during shutdown', {
        diagnosticRef: orderEventDiagnosticReference(error),
      });
    });
  }

  /** Runs one bounded pass, never overlapping another pass in this process. */
  async runScheduledPass(): Promise<OrderEventWorkerPassResult | undefined> {
    if (this.stopping) return undefined;
    if (this.running) {
      this.logger.warn(
        'Skipping order event delivery tick because the local worker is still running',
      );
      return undefined;
    }
    this.running = true;
    const pass = this.executePass();
    this.inFlight = pass;
    try {
      return await pass;
    } finally {
      this.running = false;
      if (this.inFlight === pass) this.inFlight = undefined;
    }
  }

  private async executePass(): Promise<OrderEventWorkerPassResult | undefined> {
    try {
      return await this.worker.runWorkerPass({
        workerId: this.workerId,
        batchSize: positiveIntegerEnv('ORDER_EVENT_DELIVERY_WORKER_BATCH_SIZE', 25, 100),
        concurrency: positiveIntegerEnv('ORDER_EVENT_DELIVERY_WORKER_CONCURRENCY', 2, 8),
        leaseMs: positiveIntegerEnv('ORDER_EVENT_DELIVERY_WORKER_LEASE_MS', 30_000, 10 * 60_000),
      });
    } catch (error) {
      this.logger.error('Order event delivery worker pass failed', {
        diagnosticRef: orderEventDiagnosticReference(error),
      });
      return undefined;
    }
  }
}
