import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PhysicalInventoryController } from '../physical-inventory.controller';

const mockContext = {
  correlationId: 'physical-correlation-id',
  tenantId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  actor: {
    kind: 'tenant' as const,
    scope: 'tenant' as const,
    userId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
    tenantId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  },
};

vi.mock('../../../infrastructure/request-context', () => ({
  getRequestContext: vi.fn(() => mockContext),
}));

const quantities = { onHand: 13, reserved: 1, allocated: 0, available: 12 };
const sale = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
  operationId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
  catalogVariantId: '01ARZ3NDEKTSV4RRFFQ69G5FAZ',
  productName: 'Brake pads',
  variantName: 'Front set',
  sku: 'BRK-001',
  quantity: 2,
  channel: 'walk_in' as const,
  reference: 'COUNTER-1',
  staffAccountId: mockContext.actor.userId,
  status: 'completed' as const,
  reversal: null,
  createdAt: '2026-12-24T08:00:00.000Z',
};

describe('PhysicalInventoryController', () => {
  const service = {
    recordPhysicalSale: vi.fn(),
    reversePhysicalSale: vi.fn(),
    listPhysicalSales: vi.fn(),
    recordInventoryStockCount: vi.fn(),
    listInventoryStockCounts: vi.fn(),
  };
  let controller: PhysicalInventoryController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new PhysicalInventoryController(service as any);
  });

  it('delegates sale recording with context-owned identity and returns mutation references', async () => {
    service.recordPhysicalSale.mockResolvedValue({
      success: true,
      duplicate: false,
      sale,
      quantities,
      auditEventId: 'audit-event-1',
    });

    const result = await controller.recordPhysicalSale({
      tenantId: 'client-supplied-tenant',
      catalogVariantId: sale.catalogVariantId,
      operationId: sale.operationId,
      quantity: 2,
      channel: 'walk_in',
      reference: 'COUNTER-1',
      staffAccountId: 'client-supplied-staff',
    });

    expect(service.recordPhysicalSale).toHaveBeenCalledWith(
      {
        catalogVariantId: sale.catalogVariantId,
        operationId: sale.operationId,
        quantity: 2,
        channel: 'walk_in',
        reference: 'COUNTER-1',
      },
      mockContext,
    );
    expect(result.auditReference).toBe('audit-event-1');
    expect(result.correlationReference).toBe('physical-correlation-id');
  });

  it('delegates reversal by movement id with a fresh operation and mandatory reason', async () => {
    service.reversePhysicalSale.mockResolvedValue({
      success: true,
      duplicate: false,
      sale: { ...sale, status: 'reversed' },
      quantities,
      auditEventId: 'audit-event-2',
    });

    const result = await controller.reversePhysicalSale(sale.id, {
      operationId: '01ARZ3NDEKTSV4RRFFQ69G5FB0',
      reason: 'Counter entry error corrected immediately',
    });

    expect(service.reversePhysicalSale).toHaveBeenCalledWith(
      sale.id,
      {
        operationId: '01ARZ3NDEKTSV4RRFFQ69G5FB0',
        reason: 'Counter entry error corrected immediately',
      },
      mockContext,
    );
    expect(result.auditReference).toBe('audit-event-2');
  });

  it('bounds sale history queries and passes tenant context to the service', async () => {
    service.listPhysicalSales.mockResolvedValue({ items: [sale], truncated: false });

    const result = await controller.listPhysicalSales(sale.catalogVariantId, '500');

    expect(service.listPhysicalSales).toHaveBeenCalledWith(mockContext, {
      catalogVariantId: sale.catalogVariantId,
      limit: 50,
    });
    expect(result.items).toHaveLength(1);
  });

  it('delegates stock-count recording and bounded history through tenant context', async () => {
    const count = {
      id: '01ARZ3NDEKTSV4RRFFQ69G5FB1',
      operationId: sale.operationId,
      catalogVariantId: sale.catalogVariantId,
      productName: 'Brake pads',
      variantName: 'Front set',
      sku: 'BRK-001',
      countedQuantity: 1,
      systemOnHandQuantity: 2,
      systemReservedQuantity: 1,
      systemAllocatedQuantity: 1,
      discrepancy: -1,
      committedShortfall: 1,
      notes: null,
      countedByAccountId: mockContext.actor.userId,
      createdAt: '2026-12-24T08:00:00.000Z',
    };
    service.recordInventoryStockCount.mockResolvedValue({
      success: true,
      duplicate: false,
      count,
      quantities,
    });
    service.listInventoryStockCounts.mockResolvedValue({ items: [count], truncated: false });

    const recorded = await controller.recordInventoryStockCount({
      catalogVariantId: sale.catalogVariantId,
      operationId: sale.operationId,
      countedQuantity: 1,
    });
    expect(service.recordInventoryStockCount).toHaveBeenCalledWith(
      {
        catalogVariantId: sale.catalogVariantId,
        operationId: sale.operationId,
        countedQuantity: 1,
      },
      mockContext,
    );
    expect(recorded.correlationReference).toBe('physical-correlation-id');

    await controller.listInventoryStockCounts(sale.catalogVariantId, '2');
    expect(service.listInventoryStockCounts).toHaveBeenCalledWith(mockContext, {
      catalogVariantId: sale.catalogVariantId,
      limit: 2,
    });
  });
});
