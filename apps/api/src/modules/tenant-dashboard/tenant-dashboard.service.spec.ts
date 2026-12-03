import { describe, expect, it, vi } from 'vitest';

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
        groupBy: vi.fn().mockResolvedValue([]),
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
