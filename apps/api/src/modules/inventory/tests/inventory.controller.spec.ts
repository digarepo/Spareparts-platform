import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InventoryController } from '../inventory.controller';
import type { CreateAdjustmentDto } from '../dto/requests/create-adjustment.dto';
import type { CreateReservationDto } from '../dto/requests/create-reservation.dto';
import type { ReleaseReservationDto } from '../dto/requests/release-reservation.dto';
import type { SetSellabilityDto } from '../dto/requests/set-sellability.dto';
import type { CreateAllocationDto } from '../dto/requests/create-allocation.dto';
import type { ReverseAllocationDto } from '../dto/requests/reverse-allocation.dto';
import type { InitializeInventoryDto } from '../dto/requests/initialize-inventory.dto';

const mockContext = {
  correlationId: 'test-correlation-id',
  tenantId: 'tenant-123',
  actor: {
    kind: 'tenant' as const,
    scope: 'tenant' as const,
    userId: 'user-123',
    tenantId: 'tenant-123',
  },
};

vi.mock('../../../infrastructure/request-context', () => ({
  getRequestContext: vi.fn(() => mockContext),
}));

describe('InventoryController', () => {
  const stockAdjustmentService = { adjustStock: vi.fn() };
  const reservationService = { createReservation: vi.fn(), releaseReservation: vi.fn() };
  const lifecycleService = {
    setSellability: vi.fn(),
    createAllocation: vi.fn(),
    reverseAllocation: vi.fn(),
    initializeInventory: vi.fn(),
  };
  let controller: InventoryController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new InventoryController(
      stockAdjustmentService as any,
      reservationService as any,
      lifecycleService as any,
    );
  });

  it('forces tenant and actor identity for stock adjustments', async () => {
    stockAdjustmentService.adjustStock.mockResolvedValue({
      success: true,
      quantities: { onHand: 11, reserved: 0, allocated: 0, available: 11 },
      movementId: '01M8V37E444X1M5097FMM4ENPX',
      auditEventId: 'audit-event-123',
      adjustedAt: new Date(),
    });
    const request: CreateAdjustmentDto = {
      tenantId: 'client-supplied-tenant',
      catalogVariantId: 'variant-123',
      adjustment: {
        adjustmentType: 'increase',
        quantity: 1,
        reason: 'Verified restock',
      },
      metadata: { initiatedBy: 'client', reasonCode: 'restock' },
    };

    const result = await controller.adjustStock(request);

    expect(stockAdjustmentService.adjustStock).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-123',
        metadata: expect.objectContaining({ initiatedBy: 'user-123' }),
      }),
      mockContext,
    );
    expect(result.auditReference).toBe('audit-event-123');
    expect(result.correlationReference).toBe('test-correlation-id');
  });

  it('forces tenant and actor identity for reservation creation', async () => {
    reservationService.createReservation.mockResolvedValue({
      success: true,
      reservation: {
        id: '01M8V37E444X1M5097FMM4ENPX',
        catalogVariantId: 'variant-123',
        quantity: 2,
        purpose: 'manual',
        expiresAt: new Date(),
        createdAt: new Date(),
      },
      quantities: { onHand: 10, reserved: 2, allocated: 0, available: 8 },
    });
    const request: CreateReservationDto = {
      tenantId: 'client-supplied-tenant',
      catalogVariantId: 'variant-123',
      quantity: 2,
      purpose: 'manual',
      referenceId: '01M8V37E444X1M5097FMM4ENPX',
      metadata: { initiatedBy: 'client', notes: 'Hold for verification' },
    };

    await controller.createReservation(request);

    expect(reservationService.createReservation).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-123',
        metadata: expect.objectContaining({ initiatedBy: 'user-123' }),
      }),
      mockContext,
    );
  });

  it('passes only the durable reservation identity for release', async () => {
    reservationService.releaseReservation.mockResolvedValue({
      success: true,
      reservation: {
        id: '01M8V37E444X1M5097FMM4ENPX',
        catalogVariantId: 'variant-123',
        quantity: 2,
        releasedAt: new Date(),
      },
      quantities: { onHand: 10, reserved: 0, allocated: 0, available: 10 },
    });
    const request: ReleaseReservationDto = {
      tenantId: 'client-supplied-tenant',
      reservationId: '01M8V37E444X1M5097FMM4ENPX',
      metadata: { initiatedBy: 'client', reason: 'manual', notes: 'Release verification hold' },
    };

    await controller.releaseReservation(request);

    expect(reservationService.releaseReservation).toHaveBeenCalledWith(
      {
        reservationId: '01M8V37E444X1M5097FMM4ENPX',
        tenantId: 'tenant-123',
        metadata: expect.objectContaining({ initiatedBy: 'user-123', reason: 'manual' }),
      },
      mockContext,
    );
  });

  it('forces tenant and actor identity for sellability mutations', async () => {
    lifecycleService.setSellability.mockResolvedValue({
      success: true,
      inventoryId: '01M8V37E444X1M5097FMM4ENPX',
      catalogVariantId: 'variant-123',
      isSellable: true,
      quantities: { onHand: 1, reserved: 0, allocated: 0, available: 1 },
      auditReference: 'audit-123',
    });
    const request: SetSellabilityDto = {
      tenantId: 'client-supplied-tenant',
      catalogVariantId: 'variant-123',
      isSellable: true,
      reason: 'Make verified stock sellable',
      metadata: { initiatedBy: 'client' },
    };

    const result = await controller.setSellability(request);

    expect(lifecycleService.setSellability).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-123', isSellable: true }),
      mockContext,
    );
    expect(result.correlationReference).toBe('test-correlation-id');
  });

  it('forces tenant and actor identity for allocation creation and reversal', async () => {
    lifecycleService.createAllocation.mockResolvedValue({ success: true });
    lifecycleService.reverseAllocation.mockResolvedValue({ success: true });
    const allocationRequest: CreateAllocationDto = {
      tenantId: 'client-supplied-tenant',
      catalogVariantId: 'variant-123',
      quantity: 1,
      purpose: 'order',
      referenceId: '01M8V37E444X1M5097FMM4ENPX',
      metadata: { initiatedBy: 'client', notes: 'Allocate verified order' },
    };
    const reversalRequest: ReverseAllocationDto = {
      tenantId: 'client-supplied-tenant',
      allocationId: '01M8V37E444X1M5097FMM4ENPX',
      metadata: {
        initiatedBy: 'client',
        reason: 'manual',
        notes: 'Reverse verification allocation',
      },
    };

    await controller.createAllocation(allocationRequest);
    await controller.reverseAllocation(reversalRequest);

    expect(lifecycleService.createAllocation).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-123' }),
      mockContext,
    );
    expect(lifecycleService.reverseAllocation).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-123' }),
      mockContext,
    );
  });

  it('forces tenant and actor identity for inventory initialization', async () => {
    lifecycleService.initializeInventory.mockResolvedValue({
      success: true,
      inventoryId: '01M8V37E444X1M5097FMM4ENPX',
      catalogVariantId: 'variant-123',
      quantities: { onHand: 0, reserved: 0, allocated: 0, available: 0 },
      status: { isActive: true, isSellable: false, lowStockThreshold: null },
      auditReference: 'audit-123',
    });
    const request: InitializeInventoryDto = {
      tenantId: 'client-supplied-tenant',
      catalogVariantId: 'variant-123',
      openingQuantity: 0,
      isSellable: false,
      reason: 'Start tracking verified variant',
      metadata: { initiatedBy: 'client', reasonCode: 'restock' },
    };

    const result = await controller.initializeInventory(request);

    expect(lifecycleService.initializeInventory).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-123',
        metadata: expect.objectContaining({ initiatedBy: 'user-123' }),
      }),
      mockContext,
    );
    expect(result.correlationReference).toBe('test-correlation-id');
  });
});
