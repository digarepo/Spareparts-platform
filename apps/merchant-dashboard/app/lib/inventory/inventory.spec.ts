import { describe, expect, it } from 'vitest';

import {
  createMerchantInventoryAdjustmentRequestBody,
  createMerchantInventoryInitializationRequestBody,
  createMerchantInventorySellabilityRequestBody,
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
