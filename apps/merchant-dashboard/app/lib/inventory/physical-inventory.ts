/** Merchant physical in-store sale and stock-count composition. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  InventoryStockCountListResponseSchema,
  PhysicalInventorySaleListResponseSchema,
  RecordInventoryStockCountResponseSchema,
  RecordPhysicalSaleResponseSchema,
  type InventoryStockCountListResponse,
  type PhysicalInventorySaleListResponse,
} from '@spareparts/contracts/inventory';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';

export type MerchantPhysicalSaleInput = {
  catalogVariantId: string;
  operationId: string;
  quantity: number;
  channel: 'walk_in';
  reference?: string;
};

/** Builds the physical sale command body. Tenant and staff identity stay server-derived. */
export function createMerchantPhysicalSaleRequestBody(input: MerchantPhysicalSaleInput) {
  const reference = input.reference?.trim();
  return {
    catalogVariantId: input.catalogVariantId,
    operationId: input.operationId,
    quantity: input.quantity,
    channel: input.channel,
    ...(reference ? { reference } : {}),
  };
}

export type MerchantPhysicalSaleReversalInput = {
  saleMovementId: string;
  operationId: string;
  reason: string;
};

/** Builds the linked compensating reversal command body. */
export function createMerchantPhysicalSaleReversalRequestBody(
  input: Omit<MerchantPhysicalSaleReversalInput, 'saleMovementId'>,
) {
  return {
    operationId: input.operationId,
    reason: input.reason,
  };
}

export type MerchantInventoryStockCountInput = {
  catalogVariantId: string;
  operationId: string;
  countedQuantity: number;
  notes?: string;
};

/** Builds the append-only physical count command body without quantity mutation semantics. */
export function createMerchantInventoryStockCountRequestBody(
  input: MerchantInventoryStockCountInput,
) {
  const notes = input.notes?.trim();
  return {
    catalogVariantId: input.catalogVariantId,
    operationId: input.operationId,
    countedQuantity: input.countedQuantity,
    ...(notes ? { notes } : {}),
  };
}

/** Derives editable correction input from count evidence without treating the count as a stock mutation. */
export function createMerchantStockCountAdjustmentPrefill(count: {
  countedQuantity: number;
  systemOnHandQuantity: number;
  discrepancy: number;
  operationId: string;
}) {
  return {
    adjustmentType: count.discrepancy < 0 ? ('decrease' as const) : ('increase' as const),
    quantity: Math.max(1, Math.abs(count.discrepancy)),
    reason: `Physical count correction after verification. Counted ${count.countedQuantity.toLocaleString()} while the system showed ${count.systemOnHandQuantity.toLocaleString()} on hand.`,
    notes: `Physical count operation ${count.operationId}`,
  };
}

function physicalSalesPath(catalogVariantId: string, limit: number): string {
  const params = new URLSearchParams();
  params.set('catalogVariantId', catalogVariantId);
  params.set('limit', String(limit));
  return `/inventory/physical-sales?${params.toString()}`;
}

/** Creates query options for recent physical sale evidence on one variant. */
export function merchantPhysicalSaleHistoryQueryOptions(catalogVariantId: string, limit = 8) {
  return {
    queryKey: merchantQueryKeys.inventory({
      physicalSales: true,
      catalogVariantId,
      limit,
    }),
    queryFn: async (): Promise<PhysicalInventorySaleListResponse> =>
      apiClient.get(physicalSalesPath(catalogVariantId, limit), {
        schema: PhysicalInventorySaleListResponseSchema,
        auth: 'required',
      }),
    staleTime: 0,
  };
}

/** Subscribes to recent physical sale evidence for one variant. */
export function useMerchantPhysicalSaleHistoryQuery(catalogVariantId: string, limit = 8) {
  return useQuery({
    ...merchantPhysicalSaleHistoryQueryOptions(catalogVariantId, limit),
    staleTime: 0,
  });
}

function stockCountsPath(catalogVariantId: string, limit: number): string {
  const params = new URLSearchParams();
  params.set('catalogVariantId', catalogVariantId);
  params.set('limit', String(limit));
  return `/inventory/stock-counts?${params.toString()}`;
}

/** Creates query options for recent physical count evidence on one variant. */
export function merchantInventoryStockCountHistoryQueryOptions(
  catalogVariantId: string,
  limit = 5,
) {
  return {
    queryKey: merchantQueryKeys.inventory({
      stockCounts: true,
      catalogVariantId,
      limit,
    }),
    queryFn: async (): Promise<InventoryStockCountListResponse> =>
      apiClient.get(stockCountsPath(catalogVariantId, limit), {
        schema: InventoryStockCountListResponseSchema,
        auth: 'required',
      }),
    staleTime: 0,
  };
}

/** Subscribes to recent physical count evidence for one variant. */
export function useMerchantInventoryStockCountHistoryQuery(catalogVariantId: string, limit = 5) {
  return useQuery({
    ...merchantInventoryStockCountHistoryQueryOptions(catalogVariantId, limit),
    staleTime: 0,
  });
}

async function invalidateInventoryReads(queryClient: ReturnType<typeof useQueryClient>) {
  await queryClient.invalidateQueries({
    queryKey: [...merchantQueryKeys.all, 'inventory', 'list'],
  });
}

/** Records an immediate walk-in sale with caller-stable operation identity. */
export function useMerchantPhysicalSaleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MerchantPhysicalSaleInput) =>
      apiClient.post('/inventory/physical-sales', createMerchantPhysicalSaleRequestBody(input), {
        schema: RecordPhysicalSaleResponseSchema,
        auth: 'required',
      }),
    onSuccess: async () => invalidateInventoryReads(queryClient),
  });
}

/** Records a linked compensating movement for one completed physical sale. */
export function useMerchantPhysicalSaleReversalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MerchantPhysicalSaleReversalInput) =>
      apiClient.post(
        `/inventory/physical-sales/${encodeURIComponent(input.saleMovementId)}/reversal`,
        createMerchantPhysicalSaleReversalRequestBody(input),
        {
          schema: RecordPhysicalSaleResponseSchema,
          auth: 'required',
        },
      ),
    onSuccess: async () => invalidateInventoryReads(queryClient),
  });
}

/** Records physical verification evidence without mutating authoritative quantities. */
export function useMerchantInventoryStockCountMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MerchantInventoryStockCountInput) =>
      apiClient.post(
        '/inventory/stock-counts',
        createMerchantInventoryStockCountRequestBody(input),
        {
          schema: RecordInventoryStockCountResponseSchema,
          auth: 'required',
        },
      ),
    onSuccess: async () => invalidateInventoryReads(queryClient),
  });
}
