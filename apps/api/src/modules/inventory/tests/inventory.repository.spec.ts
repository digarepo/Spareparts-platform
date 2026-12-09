import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { InventoryRepository } from '../repositories/inventory.repository';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { StockMovementType } from '@spareparts/contracts';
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
  id: 'inventory-123',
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

describe('InventoryRepository', () => {
  let tx: any;
  let repository: InventoryRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    tx = {
      inventoryItem: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        findUniqueOrThrow: vi.fn(),
      },
      inventoryReservation: {
        create: vi.fn(),
        findFirst: vi.fn(),
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn(),
      },
      inventoryAllocation: {
        create: vi.fn(),
        findFirst: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn(),
      },
      inventoryAuditEvent: { findFirst: vi.fn() },
      variant: { findFirst: vi.fn(), findMany: vi.fn() },
      stockMovement: { create: vi.fn() },
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn(),
    };

    vi.spyOn(AuthContextManager, 'withRlsTransaction').mockImplementation(
      async (_client: unknown, operation: (txArg: unknown) => Promise<unknown>) => operation(tx),
    );
    repository = new InventoryRepository({ db: tx } as any);
  });

  it('writes inventory adjustment and movement in one transaction with the same movement id', async () => {
    tx.inventoryItem.findFirst.mockResolvedValue(inventory);
    tx.inventoryItem.update.mockResolvedValue({ ...inventory, onHandQuantity: 12 });
    tx.inventoryAuditEvent = tx.inventoryAuditEvent ?? {};
    tx.inventoryAuditEvent.findFirst = vi.fn().mockResolvedValue({ id: 'audit-event-123' });

    const result = await repository.updateQuantities(
      'tenant-123',
      'variant-123',
      { onHandQuantity: 12 },
      'Verified restock',
      undefined,
      { initiatedBy: 'user-123', reasonCode: 'restock' },
      context,
    );

    expect(result.stockMovementId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i);
    expect(result.auditEventId).toBe('audit-event-123');
    expect(tx.inventoryItem.update).toHaveBeenCalled();
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: result.stockMovementId,
        movementType: StockMovementType.INCREASE,
        quantity: 2,
        reasonCode: 'restock',
        initiatedBy: 'user-123',
      }),
    });
  });

  it('creates the durable reservation row atomically with quantity and movement writes', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: inventory.id }]);
    tx.inventoryItem.findUniqueOrThrow.mockResolvedValue({ ...inventory, reservedQuantity: 4 });
    tx.inventoryReservation.create.mockImplementation(({ data }: any) =>
      Promise.resolve({
        ...data,
        createdAt: new Date(),
        releasedAt: null,
      }),
    );

    const result = await repository.reserveStock(
      'tenant-123',
      'variant-123',
      2,
      'Reservation for manual',
      '01M8V37E444X1M5097FMM4ENPX',
      { initiatedBy: 'user-123' },
      context,
      { purpose: 'manual', expiresAt: new Date(Date.now() + 60_000) },
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.inventoryReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: result.reservationId,
        tenantId: 'tenant-123',
        inventoryId: inventory.id,
        quantity: 2,
        purpose: 'manual',
        status: 'active',
        referenceId: '01M8V37E444X1M5097FMM4ENPX',
      }),
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: result.reservationId,
        movementType: StockMovementType.RESERVATION,
        quantity: 2,
      }),
    });
    expect(result.reservation.id).toBe(result.reservationId);
  });

  it('rejects reservation creation when the guarded atomic availability update matches no row', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      repository.reserveStock(
        'tenant-123',
        'variant-123',
        2,
        'Reservation for manual',
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.inventoryReservation.create).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('releases the exact active reservation quantity and marks only that reservation released', async () => {
    const activeReservation = {
      id: 'reservation-123',
      tenantId: 'tenant-123',
      inventoryId: inventory.id,
      quantity: 2,
      purpose: 'manual',
      status: 'active',
      expiresAt: null,
      releasedAt: null,
      referenceId: null,
      createdAt: new Date(),
    };
    tx.inventoryReservation.findFirst.mockResolvedValue(activeReservation);
    tx.$queryRaw.mockResolvedValue([{ id: inventory.id }]);
    tx.inventoryReservation.updateMany.mockResolvedValue({ count: 1 });
    tx.inventoryItem.findUniqueOrThrow.mockResolvedValue({ ...inventory, reservedQuantity: 0 });
    tx.inventoryReservation.findUniqueOrThrow.mockResolvedValue({
      ...activeReservation,
      status: 'released',
      releasedAt: new Date(),
    });

    const result = await repository.releaseReservedStock(
      'tenant-123',
      'reservation-123',
      'Reservation release (manual)',
      { initiatedBy: 'user-123', reason: 'manual' },
      context,
    );

    expect(tx.inventoryReservation.findFirst).toHaveBeenCalledWith({
      where: { id: 'reservation-123', tenantId: 'tenant-123', status: 'active' },
    });
    expect(tx.inventoryReservation.updateMany).toHaveBeenCalledWith({
      where: { id: 'reservation-123', tenantId: 'tenant-123', status: 'active' },
      data: { status: 'released', releasedAt: expect.any(Date) },
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        movementType: StockMovementType.RELEASE,
        quantity: 2,
        referenceId: 'reservation-123',
      }),
    });
    expect(result.reservation.status).toBe('released');
  });

  it('refuses to release a missing or inactive reservation', async () => {
    tx.inventoryReservation.findFirst.mockResolvedValue(null);
    await expect(
      repository.releaseReservedStock(
        'tenant-123',
        'reservation-123',
        'Reservation release (manual)',
        undefined,
        context,
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('creates durable allocation rows and movements atomically', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: inventory.id }]);
    tx.inventoryAllocation.create.mockImplementation(({ data }: any) =>
      Promise.resolve({
        ...data,
        reversedAt: null,
        createdAt: new Date(),
      }),
    );
    tx.inventoryItem.findUniqueOrThrow.mockResolvedValue({ ...inventory, allocatedQuantity: 2 });

    const result = await repository.createAllocation(
      'tenant-123',
      'variant-123',
      1,
      'order',
      '01M8V37E444X1M5097FMM4ENPX',
      { initiatedBy: 'user-123' },
      context,
    );

    expect(tx.inventoryAllocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: result.allocation.id,
        quantity: 1,
        purpose: 'order',
        referenceId: '01M8V37E444X1M5097FMM4ENPX',
      }),
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ movementType: StockMovementType.ALLOCATION, quantity: 1 }),
    });
  });

  it('reverses only an active allocation with a compensating deallocation movement', async () => {
    const allocation = {
      id: 'allocation-123',
      tenantId: 'tenant-123',
      inventoryId: inventory.id,
      quantity: 1,
      purpose: 'order',
      referenceId: '01M8V37E444X1M5097FMM4ENPX',
      reversedAt: null,
      createdAt: new Date(),
    };
    tx.inventoryAllocation.findFirst.mockResolvedValue(allocation);
    tx.$queryRaw.mockResolvedValue([{ id: inventory.id }]);
    tx.inventoryItem.findUniqueOrThrow.mockResolvedValue({ ...inventory, allocatedQuantity: 0 });
    tx.inventoryAllocation.updateMany.mockResolvedValue({ count: 1 });
    tx.inventoryAllocation.findUniqueOrThrow.mockResolvedValue({
      ...allocation,
      reversedAt: new Date(),
    });

    const result = await repository.reverseAllocation(
      'tenant-123',
      'allocation-123',
      'Allocation reversal (manual)',
      { initiatedBy: 'user-123' },
      context,
    );

    expect(tx.inventoryAllocation.updateMany).toHaveBeenCalledWith({
      where: { id: 'allocation-123', tenantId: 'tenant-123', reversedAt: null },
      data: { reversedAt: expect.any(Date) },
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ movementType: StockMovementType.DEALLOCATION, quantity: 1 }),
    });
    expect(result.allocation.reversedAt).toEqual(expect.any(Date));
  });

  it('initializes inventory only for a tenant-owned untracked variant', async () => {
    tx.variant.findFirst.mockResolvedValue({ id: 'variant-123' });
    tx.inventoryItem.findFirst.mockResolvedValue(null);
    tx.inventoryItem.create.mockImplementation(({ data }: any) =>
      Promise.resolve({
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    );
    tx.inventoryAuditEvent.findFirst.mockResolvedValue({ id: 'audit-123' });

    const result = await repository.initializeInventory(
      'tenant-123',
      'variant-123',
      {
        openingQuantity: 3,
        isSellable: false,
        reason: 'Start tracking verified variant',
        metadata: { initiatedBy: 'user-123', reasonCode: 'restock' },
      },
      context,
    );

    expect(tx.inventoryItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: 'tenant-123',
        catalogVariantId: 'variant-123',
        onHandQuantity: 3,
        isSellable: false,
      }),
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        movementType: StockMovementType.INCREASE,
        quantity: 3,
        reasonCode: 'restock',
      }),
    });
    expect(result.auditEventId).toBe('audit-123');
    expect(result.stockMovementId).toBeTruthy();
  });

  it('rejects initialization for an already tracked variant', async () => {
    tx.variant.findFirst.mockResolvedValue({ id: 'variant-123' });
    tx.inventoryItem.findFirst.mockResolvedValue({ id: inventory.id });

    await expect(
      repository.initializeInventory(
        'tenant-123',
        'variant-123',
        { openingQuantity: 0, isSellable: false, reason: 'Start tracking verified variant' },
        context,
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.inventoryItem.create).not.toHaveBeenCalled();
  });
});
