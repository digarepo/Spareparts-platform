import { describe, expect, it } from 'vitest';

import {
  InventoryStockCountRecordSchema,
  PhysicalInventorySaleRecordSchema,
  RecordInventoryStockCountRequestSchema,
  RecordInventoryStockCountResponseSchema,
  RecordPhysicalSaleRequestSchema,
  RecordPhysicalSaleResponseSchema,
  ReversePhysicalSaleRequestSchema,
} from './physical-inventory';
import { InventoryOperationalListItemSchema } from './snapshots';

const operationId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const variantId = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const movementId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';

describe('physical inventory contracts', () => {
  it('accepts an immediate walk-in sale operation with client retry identity', () => {
    const parsed = RecordPhysicalSaleRequestSchema.parse({
      catalogVariantId: variantId,
      operationId,
      quantity: 2,
      channel: 'walk_in',
      reference: 'RECEIPT-1001',
    });

    expect(parsed.operationId).toBe(operationId);
    expect(parsed.channel).toBe('walk_in');
  });

  it('strips client-supplied tenant identity from physical operation requests', () => {
    const sale = RecordPhysicalSaleRequestSchema.parse({
      tenantId: 'client-controlled-tenant',
      catalogVariantId: variantId,
      operationId,
      quantity: 1,
      channel: 'walk_in',
    });
    const count = RecordInventoryStockCountRequestSchema.parse({
      tenantId: 'client-controlled-tenant',
      catalogVariantId: variantId,
      operationId,
      countedQuantity: 1,
    });

    expect(sale).not.toHaveProperty('tenantId');
    expect(count).not.toHaveProperty('tenantId');
  });

  it('rejects unfinished telephone-order channels and non-positive quantities', () => {
    expect(
      RecordPhysicalSaleRequestSchema.safeParse({
        catalogVariantId: variantId,
        operationId,
        quantity: 1,
        channel: 'phone_order',
      }).success,
    ).toBe(false);
    expect(
      RecordPhysicalSaleRequestSchema.safeParse({
        catalogVariantId: variantId,
        operationId,
        quantity: 0,
        channel: 'walk_in',
      }).success,
    ).toBe(false);
  });

  it('requires a fresh operation and explicit reason for a compensating reversal', () => {
    expect(
      ReversePhysicalSaleRequestSchema.parse({
        operationId,
        reason: 'Customer returned the incorrect item at the counter',
      }).reason.length,
    ).toBeGreaterThanOrEqual(10);
    expect(ReversePhysicalSaleRequestSchema.safeParse({ operationId, reason: 'bad' }).success).toBe(
      false,
    );
  });

  it('keeps the original sale movement and linked reversal evidence distinct', () => {
    const parsed = PhysicalInventorySaleRecordSchema.parse({
      id: movementId,
      operationId,
      catalogVariantId: variantId,
      productName: 'Brake pads',
      variantName: 'Front set',
      sku: 'BRK-001',
      quantity: 2,
      channel: 'walk_in',
      reference: 'RECEIPT-1001',
      staffAccountId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
      status: 'reversed',
      reversal: {
        movementId: '01ARZ3NDEKTSV4RRFFQ69G5FAZ',
        operationId: '01ARZ3NDEKTSV4RRFFQ69G5FB0',
        reason: 'Customer returned the incorrect item at the counter',
        reversedByAccountId: '01ARZ3NDEKTSV4RRFFQ69G5FB1',
        createdAt: '2026-12-24T08:00:00.000Z',
      },
      createdAt: '2026-12-24T07:55:00.000Z',
    });

    expect(parsed.id).not.toBe(parsed.reversal?.movementId);
    expect(parsed.status).toBe('reversed');
  });

  it('accepts zero-count physical verification evidence and exposes committed shortfall', () => {
    const request = RecordInventoryStockCountRequestSchema.parse({
      catalogVariantId: variantId,
      operationId,
      countedQuantity: 0,
      notes: 'Shelf empty during physical verification',
    });
    expect(request.countedQuantity).toBe(0);

    const record = InventoryStockCountRecordSchema.parse({
      id: movementId,
      operationId,
      catalogVariantId: variantId,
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
      countedByAccountId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
      createdAt: '2026-12-24T08:00:00.000Z',
    });
    expect(record.committedShortfall).toBe(1);
  });

  it('exposes operation traceability references on mutation responses', () => {
    const sale = PhysicalInventorySaleRecordSchema.parse({
      id: movementId,
      operationId,
      catalogVariantId: variantId,
      productName: 'Brake pads',
      variantName: 'Front set',
      sku: 'BRK-001',
      quantity: 2,
      channel: 'walk_in',
      reference: null,
      staffAccountId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
      status: 'completed',
      reversal: null,
      createdAt: '2026-12-24T07:55:00.000Z',
    });
    const quantities = { onHand: 13, reserved: 1, allocated: 0, available: 12 };

    const parsedSale = RecordPhysicalSaleResponseSchema.parse({
      success: true,
      duplicate: false,
      sale,
      quantities,
      auditReference: '01ARZ3NDEKTSV4RRFFQ69G5FB3',
      correlationReference: 'correlation-1',
    });
    expect(parsedSale.auditReference).toBe('01ARZ3NDEKTSV4RRFFQ69G5FB3');
    expect(parsedSale.correlationReference).toBe('correlation-1');
    expect(
      RecordPhysicalSaleResponseSchema.safeParse({ ...parsedSale, success: false }).success,
    ).toBe(false);

    const count = InventoryStockCountRecordSchema.parse({
      id: movementId,
      operationId,
      catalogVariantId: variantId,
      productName: 'Brake pads',
      variantName: 'Front set',
      sku: 'BRK-001',
      countedQuantity: 1,
      systemOnHandQuantity: 2,
      systemReservedQuantity: 1,
      systemAllocatedQuantity: 0,
      discrepancy: -1,
      committedShortfall: 0,
      notes: null,
      countedByAccountId: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
      createdAt: '2026-12-24T08:00:00.000Z',
    });
    const parsedCount = RecordInventoryStockCountResponseSchema.parse({
      success: true,
      duplicate: false,
      count,
      quantities,
      auditReference: movementId,
      correlationReference: 'correlation-2',
    });
    expect(parsedCount.auditReference).toBe(movementId);
    expect(parsedCount.correlationReference).toBe('correlation-2');
  });

  it('keeps latest physical verification distinct from the software update timestamp', () => {
    const item = InventoryOperationalListItemSchema.parse({
      inventoryId: movementId,
      catalogVariantId: variantId,
      productId: '01ARZ3NDEKTSV4RRFFQ69G5FB2',
      productName: 'Brake pads',
      variantName: 'Front set',
      sku: 'BRK-001',
      quantities: { onHand: 4, reserved: 2, allocated: 1, available: 1 },
      status: { isActive: true, isSellable: true, lowStockThreshold: null },
      physicalVerification: {
        lastVerifiedAt: '2026-12-24T08:00:00.000Z',
        lastCountedQuantity: 1,
        lastDiscrepancy: -3,
        lastCommittedShortfall: 2,
      },
      updatedAt: '2026-12-24T07:00:00.000Z',
    });

    expect(item.physicalVerification.lastVerifiedAt).toBe('2026-12-24T08:00:00.000Z');
    expect(item.updatedAt).toBe('2026-12-24T07:00:00.000Z');
    expect(item.physicalVerification.lastCommittedShortfall).toBe(2);
  });
});
