import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { TenantDashboardService } from './tenant-dashboard.service';

const tenantAuth: AuthContext = {
  accountId: 'account-1',
  identityId: 'identity-1',
  scope: 'tenant',
  tenantId: 'tenant-1',
};

function serviceWith(params: {
  tenantProfile: Record<string, unknown> | null;
  activeDocuments: number;
  productGroups: Array<{ status: string; _count: { _all: number } }>;
  orderGroups?: Array<{ status: string; _count: { _all: number } }>;
}) {
  const tenantFindUnique = vi.fn().mockResolvedValue(params.tenantProfile);
  const documentCount = vi.fn().mockResolvedValue(params.activeDocuments);
  const productGroupBy = vi.fn().mockResolvedValue(params.productGroups);
  const prisma = {
    db: {
      tenant: { findUnique: tenantFindUnique },
      tenantComplianceDocument: { count: documentCount },
      product: { groupBy: productGroupBy },
      order: {
        groupBy: vi.fn().mockResolvedValue(params.orderGroups ?? []),
        count: vi.fn().mockResolvedValue(0),
      },
      fulfillment: { groupBy: vi.fn().mockResolvedValue([]) },
      inventoryItem: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
    },
  } as unknown as PrismaService;

  return {
    service: new TenantDashboardService(prisma),
    tenantFindUnique,
    documentCount,
    productGroupBy,
  };
}

describe('TenantDashboardService activation state', () => {
  it('derives an incomplete activation checklist from real empty tenant state', async () => {
    const { service } = serviceWith({
      tenantProfile: {
        legalName: null,
        businessForm: null,
        tinNumber: null,
        commercialRegistrationNumber: null,
        businessLicenseNumber: null,
        licenseRenewedUntil: null,
      },
      activeDocuments: 0,
      productGroups: [],
    });

    const result = await service.getDashboard(tenantAuth);

    expect(result.activation).toEqual({
      complianceProfileComplete: false,
      activeComplianceDocumentCount: 0,
      productCount: 0,
      publishedProductCount: 0,
      setupComplete: false,
    });
  });

  it('derives completion only when profile, evidence, product, and publication state all exist', async () => {
    const { service, tenantFindUnique, documentCount, productGroupBy } = serviceWith({
      tenantProfile: {
        legalName: 'Merchants PLC',
        businessForm: 'private_limited_company',
        tinNumber: '1234567890',
        commercialRegistrationNumber: 'CR-1',
        businessLicenseNumber: 'BL-1',
        licenseRenewedUntil: new Date('2027-01-01T00:00:00.000Z'),
      },
      activeDocuments: 2,
      productGroups: [
        { status: 'draft', _count: { _all: 2 } },
        { status: 'published', _count: { _all: 1 } },
      ],
    });

    const result = await service.getDashboard(tenantAuth);

    expect(result.activation).toEqual({
      complianceProfileComplete: true,
      activeComplianceDocumentCount: 2,
      productCount: 3,
      publishedProductCount: 1,
      setupComplete: true,
    });
    expect(tenantFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'tenant-1' } }),
    );
    expect(documentCount).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', status: 'active', deletedAt: null },
    });
    expect(productGroupBy).toHaveBeenCalledWith({
      by: ['status'],
      where: { tenantId: 'tenant-1' },
      _count: { _all: true },
    });
  });

  it('does not treat an unpublished first product as setup completion', async () => {
    const { service } = serviceWith({
      tenantProfile: {
        legalName: 'Merchants PLC',
        businessForm: 'private_limited_company',
        tinNumber: '1234567890',
        commercialRegistrationNumber: 'CR-1',
        businessLicenseNumber: 'BL-1',
        licenseRenewedUntil: new Date('2027-01-01T00:00:00.000Z'),
      },
      activeDocuments: 1,
      productGroups: [{ status: 'draft', _count: { _all: 1 } }],
    });

    const result = await service.getDashboard(tenantAuth);

    expect(result.activation.productCount).toBe(1);
    expect(result.activation.publishedProductCount).toBe(0);
    expect(result.activation.setupComplete).toBe(false);
  });
});

describe('TenantDashboardService order attention counts', () => {
  const fullProfile = {
    legalName: 'Merchants PLC',
    businessForm: 'private_limited_company',
    tinNumber: '1234567890',
    commercialRegistrationNumber: 'CR-1',
    businessLicenseNumber: 'BL-1',
    licenseRenewedUntil: new Date('2027-01-01T00:00:00.000Z'),
  };

  it('counts open orders across pending, confirmed and in_progress using real lifecycle keys', async () => {
    const { service } = serviceWith({
      tenantProfile: fullProfile,
      activeDocuments: 1,
      productGroups: [{ status: 'published', _count: { _all: 1 } }],
      orderGroups: [
        { status: 'pending', _count: { _all: 3 } },
        { status: 'confirmed', _count: { _all: 2 } },
        { status: 'in_progress', _count: { _all: 4 } },
        { status: 'shipped', _count: { _all: 5 } },
        { status: 'completed', _count: { _all: 9 } },
        { status: 'cancelled', _count: { _all: 1 } },
      ],
    });

    const result = await service.getDashboard(tenantAuth);

    expect(result.orders.openCount).toBe(9);
    expect(result.orders.toConfirmCount).toBe(3);
    expect(result.orders.inTransitCount).toBe(5);
    expect(result.orders.byStatus).toMatchObject({ in_progress: 4, completed: 9 });
  });
});

describe('TenantDashboardService trends', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function trendService(rows: { revenue?: unknown[]; orders?: unknown[]; payments?: unknown[] }) {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(rows.revenue ?? [])
      .mockResolvedValueOnce(rows.orders ?? [])
      .mockResolvedValueOnce(rows.payments ?? []);
    const prisma = { db: { $queryRaw: queryRaw } } as unknown as PrismaService;
    return { service: new TenantDashboardService(prisma), queryRaw };
  }

  it('returns continuous UTC daily series with explicit zero counts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T10:30:00.000Z'));
    const { service } = trendService({
      revenue: [{ date: '2026-12-07', currency: 'ETB', total: 12_500n }],
      orders: [{ date: '2026-12-07', count: 2n }],
      payments: [
        { date: '2026-12-07', status: 'succeeded', count: 2n },
        { date: '2026-12-07', status: 'failed', count: 1n },
        { date: '2026-12-08', status: 'expired', count: 1n },
      ],
    });

    const result = await service.getTrends({ window: '7d' }, tenantAuth);

    expect(result.window).toBe('7d');
    expect(result.bucketTimezone).toBe('UTC');
    expect(result.startDate).toBe('2026-12-02');
    expect(result.endDate).toBe('2026-12-08');
    expect(result.ordersDaily).toHaveLength(7);
    expect(result.ordersDaily.at(-1)).toEqual({ date: '2026-12-08', count: 0 });
    expect(result.ordersDaily.find((point) => point.date === '2026-12-07')).toEqual({
      date: '2026-12-07',
      count: 2,
    });
    expect(result.paymentOutcomesDaily.find((point) => point.date === '2026-12-07')).toEqual({
      date: '2026-12-07',
      succeededCount: 2,
      failedCount: 1,
    });
    expect(result.paymentOutcomesDaily.find((point) => point.date === '2026-12-08')).toEqual({
      date: '2026-12-08',
      succeededCount: 0,
      failedCount: 1,
    });
    expect(result.revenueDaily).toHaveLength(7);
    expect(result.revenueDaily.find((point) => point.date === '2026-12-07')).toEqual({
      date: '2026-12-07',
      currency: 'ETB',
      amountMinor: '12500',
    });
    expect(result.revenueDaily.find((point) => point.date === '2026-12-02')).toEqual({
      date: '2026-12-02',
      currency: 'ETB',
      amountMinor: '0',
    });
  });

  it('keeps multi-currency revenue series separate instead of summing currencies', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T10:30:00.000Z'));
    const { service } = trendService({
      revenue: [
        { date: '2026-12-07', currency: 'ETB', total: 12_500n },
        { date: '2026-12-07', currency: 'USD', total: 10_00n },
      ],
    });

    const result = await service.getTrends({ window: '7d' }, tenantAuth);

    expect(result.revenueDaily).toHaveLength(14);
    expect(new Set(result.revenueDaily.map((point) => point.currency))).toEqual(
      new Set(['ETB', 'USD']),
    );
  });

  it('rejects unbounded trend windows and non-tenant contexts', async () => {
    const { service } = trendService({});

    await expect(service.getTrends({ window: '1y' }, tenantAuth)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.getTrends({ window: '7d' }, { ...tenantAuth, scope: 'platform' } as AuthContext),
    ).rejects.toThrow('Tenant dashboard requires a tenant context');
  });
});
