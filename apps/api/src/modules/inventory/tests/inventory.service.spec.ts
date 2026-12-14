import { MetricsHooks } from '../../../infrastructure/observability';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { StockAdjustmentService } from '../services/commands/stock-adjustment.service';
import { ReservationService } from '../services/commands/reservation.service';
import { InventoryLifecycleService } from '../services/commands/inventory-lifecycle.service';
import type { RequestContext } from '@spareparts/contracts';

const context: RequestContext = {
  correlationId: 'correlation-123',
  tenantId: 'tenant-123',
  actor: {
    kind: 'tenant',
    scope: 'tenant',
    userId: 'user-123',
    tenantId: 'tenant-123',
  },
};

const inventory = {
  id: '01M8V37E444X1M5097FMM4ENPX',
  tenantId: 'tenant-123',
  catalogVariantId: 'variant-123',
  onHandQuantity: 10,
  reservedQuantity: 2,
  allocatedQuantity: 1,
  isActive: true,
  isSellable: true,
  lowStockThreshold: null,
  location: null,
  source: null,
  unitCost: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function reservation(overrides: Record<string, unknown> = {}) {
  return {
    id: '01M8V37E444X1M5097FMM4ENPY',
    tenantId: 'tenant-123',
    inventoryId: inventory.id,
    quantity: 2,
    purpose: 'manual',
    status: 'active',
    expiresAt: new Date(Date.now() + 60_000),
    releasedAt: null,
    referenceId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('Inventory services', () => {
  const repository = {
    findByTenantAndVariant: vi.fn(),
    updateQuantities: vi.fn(),
    reserveStock: vi.fn(),
    releaseReservedStock: vi.fn(),
    setSellability: vi.fn(),
    createAllocation: vi.fn(),
    reverseAllocation: vi.fn(),
    initializeInventory: vi.fn(),
  };
  let adjustments: StockAdjustmentService;
  let reservations: ReservationService;
  let lifecycle: InventoryLifecycleService;

  beforeEach(() => {
    vi.clearAllMocks();
    adjustments = new StockAdjustmentService(repository as any);
    reservations = new ReservationService(repository as any, new MetricsHooks());
    lifecycle = new InventoryLifecycleService(repository as any);
  });

  it('rejects adjustment when inventory does not exist', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(null);
    await expect(
      adjustments.adjustStock(
        {
          tenantId: 'tenant-123',
          catalogVariantId: 'variant-123',
          adjustment: { adjustmentType: 'increase', quantity: 1, reason: 'Verified restock' },
          metadata: { initiatedBy: 'user-123', reasonCode: 'restock' },
        },
        context,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('returns truthful quantities and the persisted movement id for adjustment', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(inventory);
    repository.updateQuantities.mockResolvedValue({
      ...inventory,
      onHandQuantity: 12,
      stockMovementId: '01M8V37E444X1M5097FMM4ENPZ',
      auditEventId: 'audit-event-123',
    });

    const result = await adjustments.adjustStock(
      {
        tenantId: 'tenant-123',
        catalogVariantId: 'variant-123',
        adjustment: { adjustmentType: 'increase', quantity: 2, reason: 'Verified restock' },
        metadata: { initiatedBy: 'user-123', reasonCode: 'restock' },
      },
      context,
    );

    expect(result.movementId).toBe('01M8V37E444X1M5097FMM4ENPZ');
    expect(result.quantities).toEqual({ onHand: 12, reserved: 2, allocated: 1, available: 9 });
  });

  it('rejects reservation creation when inventory does not exist', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(null);
    await expect(
      reservations.createReservation(
        {
          tenantId: 'tenant-123',
          catalogVariantId: 'missing-variant',
          quantity: 1,
          purpose: 'manual',
          metadata: { initiatedBy: 'user-123' },
        },
        context,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(repository.reserveStock).not.toHaveBeenCalled();
  });

  it('rejects reservation before persistence when availability is insufficient', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(inventory);
    await expect(
      reservations.createReservation(
        {
          tenantId: 'tenant-123',
          catalogVariantId: 'variant-123',
          quantity: 8,
          purpose: 'manual',
          metadata: { initiatedBy: 'user-123' },
        },
        context,
      ),
    ).rejects.toThrow(ConflictException);
    expect(repository.reserveStock).not.toHaveBeenCalled();
  });

  it('creates a durable reservation with purpose and expiration', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(inventory);
    const activeReservation = reservation();
    repository.reserveStock.mockResolvedValue({
      ...inventory,
      reservedQuantity: 4,
      reservationId: activeReservation.id,
      stockMovementId: activeReservation.id,
      reservation: activeReservation,
    });

    const result = await reservations.createReservation(
      {
        tenantId: 'tenant-123',
        catalogVariantId: 'variant-123',
        quantity: 2,
        purpose: 'manual',
        metadata: { initiatedBy: 'user-123' },
      },
      context,
    );

    expect(repository.reserveStock).toHaveBeenCalledWith(
      'tenant-123',
      'variant-123',
      2,
      'Reservation for manual',
      undefined,
      { initiatedBy: 'user-123' },
      context,
      expect.objectContaining({ purpose: 'manual', expiresAt: expect.any(Date) }),
    );
    expect(result.reservation.id).toBe(activeReservation.id);
    expect(result.quantities.available).toBe(5);
  });

  it('releases the exact durable reservation and returns its quantity', async () => {
    const releasedReservation = reservation({ status: 'released', releasedAt: new Date() });
    repository.releaseReservedStock.mockResolvedValue({
      ...inventory,
      reservedQuantity: 0,
      stockMovementId: '01M8V37E444X1M5097FMM4ENPQ',
      reservation: releasedReservation,
    });

    const result = await reservations.releaseReservation(
      {
        tenantId: 'tenant-123',
        reservationId: releasedReservation.id,
        metadata: { initiatedBy: 'user-123', reason: 'manual', notes: 'Release verification hold' },
      },
      context,
    );

    expect(repository.releaseReservedStock).toHaveBeenCalledWith(
      'tenant-123',
      releasedReservation.id,
      'Reservation release (manual): Release verification hold',
      expect.objectContaining({ reason: 'manual' }),
      context,
    );
    expect(result.reservation.quantity).toBe(2);
    expect(result.quantities.available).toBe(9);
  });

  it('returns the real audit reference for sellability mutations', async () => {
    repository.setSellability.mockResolvedValue({
      ...inventory,
      isSellable: false,
      auditEventId: 'audit-123',
    });
    const result = await lifecycle.setSellability(
      {
        tenantId: 'tenant-123',
        catalogVariantId: 'variant-123',
        isSellable: false,
        reason: 'Temporarily remove from sale',
        metadata: { initiatedBy: 'user-123' },
      },
      context,
    );
    expect(result.auditReference).toBe('audit-123');
    expect(result.isSellable).toBe(false);
  });

  it('rejects allocation when inventory does not exist', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(null);
    await expect(
      lifecycle.createAllocation(
        {
          tenantId: 'tenant-123',
          catalogVariantId: 'missing-variant',
          quantity: 1,
          purpose: 'order',
          referenceId: '01M8V37E444X1M5097FMM4ENPX',
          metadata: { initiatedBy: 'user-123' },
        },
        context,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(repository.createAllocation).not.toHaveBeenCalled();
  });

  it('rejects allocation before persistence when availability is insufficient', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(inventory);
    await expect(
      lifecycle.createAllocation(
        {
          tenantId: 'tenant-123',
          catalogVariantId: 'variant-123',
          quantity: 8,
          purpose: 'order',
          referenceId: '01M8V37E444X1M5097FMM4ENPX',
          metadata: { initiatedBy: 'user-123' },
        },
        context,
      ),
    ).rejects.toThrow(ConflictException);
    expect(repository.createAllocation).not.toHaveBeenCalled();
  });

  it('returns the persisted allocation for successful allocation', async () => {
    repository.findByTenantAndVariant.mockResolvedValue(inventory);
    repository.createAllocation.mockResolvedValue({
      ...inventory,
      allocatedQuantity: 2,
      stockMovementId: '01M8V37E444X1M5097FMM4ENPA',
      allocation: {
        id: '01M8V37E444X1M5097FMM4ENPA',
        tenantId: 'tenant-123',
        inventoryId: inventory.id,
        quantity: 1,
        purpose: 'order',
        referenceId: '01M8V37E444X1M5097FMM4ENPX',
        reversedAt: null,
        createdAt: new Date(),
      },
    });

    const result = await lifecycle.createAllocation(
      {
        tenantId: 'tenant-123',
        catalogVariantId: 'variant-123',
        quantity: 1,
        purpose: 'order',
        referenceId: '01M8V37E444X1M5097FMM4ENPX',
        metadata: { initiatedBy: 'user-123' },
      },
      context,
    );

    expect(result.allocation.id).toBe('01M8V37E444X1M5097FMM4ENPA');
    expect(result.quantities.available).toBe(6);
  });

  it('returns truthful initialized inventory evidence', async () => {
    repository.initializeInventory.mockResolvedValue({
      ...inventory,
      onHandQuantity: 0,
      reservedQuantity: 0,
      allocatedQuantity: 0,
      isSellable: false,
      auditEventId: 'audit-initialize-123',
      stockMovementId: undefined,
    });

    const result = await lifecycle.initializeInventory(
      {
        tenantId: 'tenant-123',
        catalogVariantId: 'variant-123',
        openingQuantity: 0,
        isSellable: false,
        reason: 'Start tracking verified variant',
        metadata: { initiatedBy: 'user-123', reasonCode: 'restock' },
      },
      context,
    );

    expect(result.auditReference).toBe('audit-initialize-123');
    expect(result.quantities.available).toBe(0);
    expect(result.movementId).toBeUndefined();
  });
});
