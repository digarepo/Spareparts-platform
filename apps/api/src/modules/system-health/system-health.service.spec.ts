import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../../auth/auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { SystemHealthService } from './system-health.service';

const platform = { accountId: 'staff-account', scope: 'platform' } as AuthContext;
const tenant = { accountId: 'tenant-account', scope: 'tenant' } as AuthContext;

function fixture(
  permissions: string[] = ['view:system-health'],
  options: {
    postgresFails?: boolean;
    redisFails?: boolean;
    searchFails?: boolean;
    paymentGroups?: { processingStatus: string; _count: { _all: number } }[];
    paymentsFails?: boolean;
    searchProvider?: 'postgres' | 'elasticsearch';
  } = {},
) {
  const getAuthorizationContext = vi.fn().mockResolvedValue({ permissions });
  const checkConnectivity = options.postgresFails
    ? vi.fn().mockRejectedValue(new Error('down'))
    : vi.fn().mockResolvedValue(undefined);
  const groupBy = options.paymentsFails
    ? vi.fn().mockRejectedValue(new Error('down'))
    : vi.fn().mockResolvedValue(options.paymentGroups ?? []);
  const ping = options.redisFails
    ? vi.fn().mockRejectedValue(new Error('down'))
    : vi.fn().mockResolvedValue('PONG');
  const searchPing = options.searchFails
    ? vi.fn().mockRejectedValue(new Error('down'))
    : vi.fn().mockResolvedValue(undefined);
  return {
    service: new SystemHealthService(
      { getAuthorizationContext } as unknown as AuthService,
      {
        checkConnectivity,
        db: { paymentProviderEvent: { groupBy } },
      } as unknown as PrismaService,
      { ping } as never,
      { ping: searchPing } as never,
      options.searchProvider ?? 'postgres',
    ),
    groupBy,
  };
}

describe('SystemHealthService', () => {
  it('reports all dependencies operational when probes succeed', async () => {
    const { service } = fixture(['view:system-health'], {
      paymentGroups: [{ processingStatus: 'processed', _count: { _all: 3 } }],
    });
    const health = await service.health(platform);
    expect(health.overall).toBe('ok');
    expect(health.dependencies).toHaveLength(5);
    expect(health.dependencies.map((d) => d.id)).toEqual([
      'api',
      'postgres',
      'redis',
      'search',
      'payments',
    ]);
    expect(health.checkedAt).toBeDefined();
    expect(health.dependencies.find((d) => d.id === 'search')?.label).toBe('Search (PostgreSQL)');
  });

  it('labels the search dependency for the elasticsearch provider', async () => {
    const { service } = fixture(['view:system-health'], { searchProvider: 'elasticsearch' });
    const health = await service.health(platform);
    expect(health.dependencies.find((d) => d.id === 'search')?.label).toBe(
      'Search (Elasticsearch)',
    );
  });

  it('marks only the failing dependency unavailable', async () => {
    const { service } = fixture(['view:system-health'], { searchFails: true });
    const health = await service.health(platform);
    expect(health.overall).toBe('unavailable');
    const byId = Object.fromEntries(health.dependencies.map((d) => [d.id, d.status]));
    expect(byId.search).toBe('unavailable');
    expect(byId.postgres).toBe('ok');
    expect(byId.payments).toBe('unknown');
  });

  it('degrades payments health when provider events recently failed', async () => {
    const { service } = fixture(['view:system-health'], {
      paymentGroups: [
        { processingStatus: 'processed', _count: { _all: 4 } },
        { processingStatus: 'failed', _count: { _all: 2 } },
      ],
    });
    const health = await service.health(platform);
    const payments = health.dependencies.find((d) => d.id === 'payments');
    expect(payments?.status).toBe('degraded');
    expect(payments?.detail).toContain('2 of 6');
    expect(health.overall).toBe('degraded');
  });

  it('requires the view:system-health permission and platform scope', async () => {
    const { service } = fixture([]);
    await expect(service.health(platform)).rejects.toBeInstanceOf(ForbiddenException);
    const withPermission = fixture(['view:system-health']);
    await expect(withPermission.service.health(tenant)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
