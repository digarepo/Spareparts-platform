import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import {
  AdminSystemHealthResponseSchema,
  type AdminHealthDependency,
  type AdminHealthStatus,
  type AdminSystemHealthResponse,
} from '@spareparts/contracts/admin';
import type { ProductSearchAdapter } from '@spareparts/search-infrastructure';
import { SEARCH_ADAPTER, SEARCH_PROVIDER } from '../search/search.tokens';
import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';

/**
 * Read-only dependency posture for the platform-admin health surface.
 *
 * @remarks Every dependency is evaluated independently; a failing probe marks
 * that dependency only. 'unknown' is used when a signal cannot be evaluated
 * (no events yet), never as a stand-in for health.
 */
@Injectable()
export class SystemHealthService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    @Inject(SEARCH_ADAPTER) private readonly searchAdapter: ProductSearchAdapter,
    @Inject(SEARCH_PROVIDER)
    private readonly searchProvider: 'postgres' | 'elasticsearch' = 'postgres',
  ) {}

  async health(auth: AuthContext): Promise<AdminSystemHealthResponse> {
    await this.requirePermission(auth, 'view:system-health');
    const [postgres, redis, search, payments] = await Promise.all([
      this.probe('postgres', async () => {
        await this.prisma.checkConnectivity();
      }),
      this.probe('redis', async () => {
        const pong = await this.redis.ping();
        if (pong !== 'PONG') throw new Error('unexpected redis response');
      }),
      this.probe('search', async () => {
        await this.searchAdapter.ping();
      }),
      this.paymentsHealth(),
    ]);
    const dependencies: AdminHealthDependency[] = [
      { id: 'api', label: 'API', status: 'ok', detail: 'Responding' },
      postgres,
      redis,
      search,
      payments,
    ];
    const overall = dependencies.reduce<AdminHealthStatus>(
      (worst, dependency) => (rank(dependency.status) > rank(worst) ? dependency.status : worst),
      'ok',
    );
    return AdminSystemHealthResponseSchema.parse({
      checkedAt: new Date().toISOString(),
      overall,
      dependencies,
    });
  }

  private async probe(
    id: AdminHealthDependency['id'],
    check: () => Promise<void>,
  ): Promise<AdminHealthDependency> {
    const label = id === 'search' ? this.searchLabel() : labelFor(id);
    try {
      await check();
      return { id, label, status: 'ok', detail: 'Reachable' };
    } catch {
      return { id, label, status: 'unavailable', detail: 'Not reachable' };
    }
  }

  private searchLabel(): string {
    return this.searchProvider === 'postgres' ? 'Search (PostgreSQL)' : 'Search (Elasticsearch)';
  }

  /**
   * Aggregated provider health: recent provider-event processing failures in
   * the last 24 hours degrade the signal; no events yet is 'unknown'.
   */
  private async paymentsHealth(): Promise<AdminHealthDependency> {
    try {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const groups = await this.prisma.db.paymentProviderEvent.groupBy({
        by: ['processingStatus'],
        where: { receivedAt: { gte: since } },
        _count: { _all: true },
      });
      const failed = groups.find((group) => group.processingStatus === 'failed')?._count._all ?? 0;
      const total = groups.reduce((sum, group) => sum + group._count._all, 0);
      if (total === 0) {
        return {
          id: 'payments',
          label: 'Payments provider',
          status: 'unknown',
          detail: 'No provider events in the last 24 hours',
        };
      }
      return {
        id: 'payments',
        label: 'Payments provider',
        status: failed > 0 ? 'degraded' : 'ok',
        detail:
          failed > 0
            ? `${failed} of ${total} recent provider events failed processing`
            : `${total} recent provider events processed`,
      };
    } catch {
      return {
        id: 'payments',
        label: 'Payments provider',
        status: 'unavailable',
        detail: 'Provider event signal not reachable',
      };
    }
  }

  private async requirePermission(auth: AuthContext, permission: string): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(permission)) {
      throw new ForbiddenException(`The ${permission} permission is required`);
    }
  }
}

const LABELS: Record<AdminHealthDependency['id'], string> = {
  api: 'API',
  postgres: 'Database',
  redis: 'Redis',
  search: 'Search (Elasticsearch)',
  payments: 'Payments provider',
};

function labelFor(id: AdminHealthDependency['id']): string {
  return LABELS[id];
}

function rank(status: AdminHealthStatus): number {
  switch (status) {
    case 'ok':
      return 0;
    case 'unknown':
      return 1;
    case 'degraded':
      return 2;
    case 'unavailable':
      return 3;
  }
}
