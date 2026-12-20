import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { SEARCH_PROVIDER } from '../search/search.tokens';
import { SearchProjectionSyncService } from './search-projection-sync.service';
import type { SearchProjectionSyncResult } from './search-projection-sync.service';

const SEARCH_PROJECTION_SYNC_LOCK_KEY = 0x53524348; // 'SRCH' namespace discriminator

/**
 * Automatic search-projection sync scheduler with database-coordinated execution.
 *
 * @remarks Exactly one API worker may hold the transaction-scoped PostgreSQL
 * advisory lock at a time. Workers that do not acquire the lock skip the tick,
 * so horizontal deployment cannot duplicate index writes. The lock is released
 * automatically if the worker crashes or its database connection disappears.
 * Disabled by default outside production; the governed reindex endpoint always
 * remains the explicit fallback.
 */
@Injectable()
export class SearchProjectionSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchProjectionSyncScheduler.name);
  private timer: NodeJS.Timeout | undefined;
  private initialTimer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: SearchProjectionSyncService,
    @Inject(SEARCH_PROVIDER)
    private readonly searchProvider: 'postgres' | 'elasticsearch' = 'postgres',
  ) {}

  onModuleInit(): void {
    if (this.searchProvider === 'postgres') {
      // PostgreSQL reads the system of record directly; there is no
      // Elasticsearch projection to maintain. Queued rows are preserved
      // untouched for a separately reviewed reconciliation procedure.
      this.logger.log(
        'Search projection sync scheduler disabled: PostgreSQL search provider reads the system of record directly',
      );
      return;
    }
    if (!this.isEnabled()) {
      this.logger.log(
        'Automatic search projection sync scheduler disabled; governed reindex remains available',
      );
      return;
    }

    const intervalSeconds = this.positiveIntegerEnv('SEARCH_PROJECTION_SYNC_INTERVAL_SECONDS', 30);
    const initialDelaySeconds = this.positiveIntegerEnv(
      'SEARCH_PROJECTION_SYNC_INITIAL_DELAY_SECONDS',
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
    this.logger.log('Automatic search projection sync scheduler enabled', {
      intervalSeconds,
      initialDelaySeconds,
    });
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
  }

  /** Runs one coordinated pass, returning undefined when another worker owns the lock. */
  async runScheduledPass(): Promise<SearchProjectionSyncResult | undefined> {
    if (this.running) {
      this.logger.warn('Skipping projection sync tick because the local worker is still running');
      return undefined;
    }
    this.running = true;
    try {
      return await this.runWithDistributedLock();
    } catch (error) {
      this.logger.error('Scheduled search projection sync pass failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    } finally {
      this.running = false;
    }
  }

  /** Exposes lock behavior directly for focused verification. */
  async runWithDistributedLock(): Promise<SearchProjectionSyncResult | undefined> {
    const context = {
      accountId: 'search-projection-sync-scheduler',
      scope: 'system',
      identityId: 'search-projection-sync-scheduler',
      isInternalSystem: true as const,
      systemType: 'cron' as const,
      reason: 'automatic incremental search projection sync',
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
        ).$queryRaw`SELECT pg_try_advisory_xact_lock(${SEARCH_PROJECTION_SYNC_LOCK_KEY}) AS locked`;
        if (locked[0]?.locked !== true) {
          this.logger.log(
            'Skipping projection sync tick because another worker holds the database lock',
          );
          return undefined;
        }
        return this.sync.runPass();
      }),
    );
  }

  private isEnabled(): boolean {
    const configured = process.env.SEARCH_PROJECTION_SYNC_ENABLED;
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
