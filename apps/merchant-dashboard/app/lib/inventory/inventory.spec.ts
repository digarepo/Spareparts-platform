import { describe, expect, it } from 'vitest';

import {
  createMerchantInventoryAdjustmentRequestBody,
  createMerchantInventoryInitializationRequestBody,
  createMerchantInventorySellabilityRequestBody,
  createMerchantPhysicalSaleRequestBody,
  createMerchantPhysicalSaleReversalRequestBody,
  createMerchantInventoryStockCountRequestBody,
  createMerchantStockCountAdjustmentPrefill,
  parseMerchantInventoryListSearchParams,
} from './index';

describe('merchant inventory composition', () => {
  it('parses shareable inventory list state conservatively', () => {
    expect(
      parseMerchantInventoryListSearchParams(new URLSearchParams('page=2&page_size=50&q=brake')),
    ).toEqual({
      pageIndex: 1,
      pageSize: 50,
      search: 'brake',
    });
    expect(
      parseMerchantInventoryListSearchParams(new URLSearchParams('page=-4&page_size=1000')),
    ).toEqual({
      pageIndex: 0,
      pageSize: 100,
      search: undefined,
    });
  });

  it('builds adjustment payloads without client-controlled tenant or actor identity', () => {
    const body = createMerchantInventoryAdjustmentRequestBody({
      catalogVariantId: '01K00000000000000000000021',
      adjustmentType: 'decrease',
      quantity: 2,
      reason: 'Damaged units removed',
      reasonCode: 'damage',
      notes: 'Warehouse inspection',
    });

    expect(body).toEqual({
      catalogVariantId: '01K00000000000000000000021',
      adjustment: {
        adjustmentType: 'decrease',
        quantity: 2,
        reason: 'Damaged units removed',
      },
      metadata: {
        initiatedBy: 'merchant-dashboard',
        notes: 'Warehouse inspection',
        reasonCode: 'damage',
      },
    });
    expect(body).not.toHaveProperty('tenantId');
    expect(body.metadata.initiatedBy).toBe('merchant-dashboard');
  });

  it('builds initialization payloads without client-controlled tenant or actor identity', () => {
    const body = createMerchantInventoryInitializationRequestBody({
      catalogVariantId: '01K00000000000000000000022',
      openingQuantity: 4,
      isSellable: false,
      lowStockThreshold: 1,
      reason: 'Start tracking verified supplier stock',
      reasonCode: 'restock',
      notes: 'Opening supplier receipt',
    });

    expect(body).toEqual({
      catalogVariantId: '01K00000000000000000000022',
      openingQuantity: 4,
      isSellable: false,
      lowStockThreshold: 1,
      reason: 'Start tracking verified supplier stock',
      metadata: {
        initiatedBy: 'merchant-dashboard',
        notes: 'Opening supplier receipt',
        reasonCode: 'restock',
      },
    });
    expect(body).not.toHaveProperty('tenantId');
    expect(body.metadata.initiatedBy).toBe('merchant-dashboard');
  });

  it('builds physical sale retry payloads without client-controlled tenant or actor identity', () => {
    const body = createMerchantPhysicalSaleRequestBody({
      catalogVariantId: '01K00000000000000000000023',
      operationId: '01K00000000000000000000024',
      quantity: 2,
      channel: 'walk_in',
      reference: 'COUNTER-1001',
    });

    expect(body).toEqual({
      catalogVariantId: '01K00000000000000000000023',
      operationId: '01K00000000000000000000024',
      quantity: 2,
      channel: 'walk_in',
      reference: 'COUNTER-1001',
    });
    expect(body).not.toHaveProperty('tenantId');
    expect(body).not.toHaveProperty('staffAccountId');
  });

  it('omits empty physical sale references while retaining the retry operation identity', () => {
    const body = createMerchantPhysicalSaleRequestBody({
      catalogVariantId: '01K00000000000000000000023',
      operationId: '01K00000000000000000000024',
      quantity: 1,
      channel: 'walk_in',
    });

    expect(body.operationId).toBe('01K00000000000000000000024');
    expect(body).not.toHaveProperty('reference');
  });

  it('builds reversal and stock-count payloads with fresh operation identity only', () => {
    const reversal = createMerchantPhysicalSaleReversalRequestBody({
      operationId: '01K00000000000000000000025',
      reason: 'Incorrect item was scanned at the counter',
    });
    expect(reversal).toEqual({
      operationId: '01K00000000000000000000025',
      reason: 'Incorrect item was scanned at the counter',
    });
    expect(reversal).not.toHaveProperty('tenantId');

    const count = createMerchantInventoryStockCountRequestBody({
      catalogVariantId: '01K00000000000000000000023',
      operationId: '01K00000000000000000000026',
      countedQuantity: 0,
      notes: 'Shelf empty during physical verification',
    });
    expect(count).toEqual({
      catalogVariantId: '01K00000000000000000000023',
      operationId: '01K00000000000000000000026',
      countedQuantity: 0,
      notes: 'Shelf empty during physical verification',
    });
    expect(count).not.toHaveProperty('tenantId');
    expect(count).not.toHaveProperty('countedByAccountId');
  });

  it('derives editable count corrections without treating count evidence as a stock mutation', () => {
    const shortage = createMerchantStockCountAdjustmentPrefill({
      countedQuantity: 1,
      systemOnHandQuantity: 4,
      discrepancy: -3,
      operationId: '01K00000000000000000000027',
    });
    expect(shortage).toEqual({
      adjustmentType: 'decrease',
      quantity: 3,
      reason:
        'Physical count correction after verification. Counted 1 while the system showed 4 on hand.',
      notes: 'Physical count operation 01K00000000000000000000027',
    });

    const surplus = createMerchantStockCountAdjustmentPrefill({
      countedQuantity: 6,
      systemOnHandQuantity: 4,
      discrepancy: 2,
      operationId: '01K00000000000000000000028',
    });
    expect(surplus.adjustmentType).toBe('increase');
    expect(surplus.quantity).toBe(2);
  });

  it('builds sellability payloads without client-controlled tenant or actor identity', () => {
    const body = createMerchantInventorySellabilityRequestBody({
      catalogVariantId: '01K00000000000000000000022',
      isSellable: true,
      reason: 'Verified stock approved for sale',
      notes: 'Inventory review completed',
    });

    expect(body).toEqual({
      catalogVariantId: '01K00000000000000000000022',
      isSellable: true,
      reason: 'Verified stock approved for sale',
      metadata: {
        initiatedBy: 'merchant-dashboard',
        notes: 'Inventory review completed',
      },
    });
    expect(body).not.toHaveProperty('tenantId');
    expect(body.metadata.initiatedBy).toBe('merchant-dashboard');
  });
});
