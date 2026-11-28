import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import type { PaymentReconciliationRunResponse } from '@spareparts/contracts/payments';

const PAYMENT_RECONCILIATION_LOCK_KEY = 0x50594d54; // 'PYMT' namespace discriminator

/**
 * Automatic payment-reconciliation scheduler with database-coordinated execution.
 *
 * @remarks Exactly one API worker may hold the transaction-scoped PostgreSQL
 * advisory lock at a time. Workers that do not acquire the lock skip the tick,
 * so horizontal deployment cannot duplicate provider verification calls. The
 * lock is released automatically if the worker crashes or its database
 * connection disappears.
 */
@Injectable()
export class PaymentReconciliationScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentReconciliationScheduler.name);
  private timer: NodeJS.Timeout | undefined;
  private initialTimer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: PaymentReconciliationService,
  ) {}

  onModuleInit(): void {
    if (!this.isEnabled()) {
      this.logger.log(
        'Automatic payment reconciliation scheduler disabled; operator endpoint remains available',
      );
      return;
    }

    const intervalSeconds = this.positiveIntegerEnv('PAYMENT_RECONCILIATION_INTERVAL_SECONDS', 60);
    const initialDelaySeconds = this.positiveIntegerEnv(
      'PAYMENT_RECONCILIATION_INITIAL_DELAY_SECONDS',
      15,
    );
    this.timer = setInterval(() => {
      void this.runScheduledPass();
    }, intervalSeconds * 1000);
    this.timer.unref();
    this.initialTimer = setTimeout(() => {
      void this.runScheduledPass();
    }, initialDelaySeconds * 1000);
    this.initialTimer.unref();
    this.logger.log('Automatic payment reconciliation scheduler enabled', {
      intervalSeconds,
      initialDelaySeconds,
    });
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
  }

  /** Runs one coordinated pass, returning undefined when another worker owns the lock. */
  async runScheduledPass(): Promise<PaymentReconciliationRunResponse | undefined> {
    if (this.running) {
      this.logger.warn('Skipping reconciliation tick because the local worker is still running');
      return undefined;
    }
    this.running = true;
    try {
      return await this.runWithDistributedLock();
    } catch (error) {
      this.logger.error('Scheduled payment reconciliation pass failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    } finally {
      this.running = false;
    }
  }

  /** Exposes lock behavior directly for focused verification. */
  async runWithDistributedLock(
    body: unknown = {},
  ): Promise<PaymentReconciliationRunResponse | undefined> {
    const context = {
      accountId: 'payment-reconciliation-scheduler',
      scope: 'system',
      identityId: 'payment-reconciliation-scheduler',
      isInternalSystem: true as const,
      systemType: 'cron' as const,
      reason: 'automatic bounded provider payment reconciliation',
    };

    return AuthContextManager.withContext(context, () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (tx) => {
        const locked = await (
          tx as {
            $queryRaw: (
              strings: TemplateStringsArray,
              ...values: unknown[]
            ) => Promise<Array<{ locked: boolean }>>;
          }
        ).$queryRaw`SELECT pg_try_advisory_xact_lock(${PAYMENT_RECONCILIATION_LOCK_KEY}) AS locked`;
        if (locked[0]?.locked !== true) {
          this.logger.log(
            'Skipping reconciliation tick because another worker holds the database lock',
          );
          return undefined;
        }
        return this.reconciliation.run(body);
      }),
    );
  }

  private isEnabled(): boolean {
    const configured = process.env.PAYMENT_RECONCILIATION_SCHEDULER_ENABLED;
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
