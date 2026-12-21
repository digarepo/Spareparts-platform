/** Merchant inventory mutations backed by canonical `/inventory` commands. */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';

export const MerchantInventoryAdjustmentResponseSchema = z.object({
  success: z.boolean(),
  quantities: z.object({
    onHand: z.number().int().nonnegative(),
    reserved: z.number().int().nonnegative(),
    allocated: z.number().int().nonnegative(),
    available: z.number().int(),
  }),
  movementId: z.string().min(1),
  adjustedAt: z.iso.datetime(),
  warnings: z.array(z.string()).optional(),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});

export type MerchantInventoryAdjustmentInput = {
  catalogVariantId: string;
  adjustmentType: 'increase' | 'decrease';
  quantity: number;
  reason: string;
  reasonCode: 'opening' | 'restock' | 'correction' | 'damage' | 'shrinkage' | 'return';
  notes?: string;
};

/** Builds the canonical adjustment request body. Tenant identity is never client-supplied. */
export function createMerchantInventoryAdjustmentRequestBody(
  input: MerchantInventoryAdjustmentInput,
) {
  return {
    catalogVariantId: input.catalogVariantId,
    adjustment: {
      adjustmentType: input.adjustmentType,
      quantity: input.quantity,
      reason: input.reason,
    },
    metadata: {
      initiatedBy: 'merchant-dashboard',
      notes: input.notes ?? 'Merchant inventory adjustment',
      reasonCode: input.reasonCode,
    },
  };
}

export const MerchantInventoryInitializationResponseSchema = z.object({
  success: z.boolean(),
  inventoryId: z.string().min(1),
  catalogVariantId: z.string().min(1),
  quantities: z.object({
    onHand: z.number().int().nonnegative(),
    reserved: z.number().int().nonnegative(),
    allocated: z.number().int().nonnegative(),
    available: z.number().int(),
  }),
  status: z.object({
    isActive: z.boolean(),
    isSellable: z.boolean(),
    lowStockThreshold: z.number().int().nonnegative().nullable(),
  }),
  movementId: z.string().min(1).optional(),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});

export type MerchantInventoryInitializationInput = {
  catalogVariantId: string;
  openingQuantity: number;
  isSellable: boolean;
  lowStockThreshold?: number;
  reason: string;
  reasonCode: 'opening' | 'restock' | 'correction' | 'damage' | 'shrinkage' | 'return';
  notes?: string;
};

/** Builds the canonical inventory initialization request body. */
export function createMerchantInventoryInitializationRequestBody(
  input: MerchantInventoryInitializationInput,
) {
  return {
    catalogVariantId: input.catalogVariantId,
    openingQuantity: input.openingQuantity,
    isSellable: input.isSellable,
    ...(input.lowStockThreshold !== undefined
      ? { lowStockThreshold: input.lowStockThreshold }
      : {}),
    reason: input.reason,
    metadata: {
      initiatedBy: 'merchant-dashboard',
      notes: input.notes ?? 'Merchant inventory initialization',
      reasonCode: input.reasonCode,
    },
  };
}

/** Executes explicit inventory initialization and invalidates inventory reads. */
export function useMerchantInventoryInitializationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MerchantInventoryInitializationInput) =>
      apiClient.post(
        '/inventory/initialize',
        createMerchantInventoryInitializationRequestBody(input),
        { schema: MerchantInventoryInitializationResponseSchema, auth: 'required' },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.all, 'inventory', 'list'],
      });
    },
  });
}

export const MerchantInventorySellabilityResponseSchema = z.object({
  success: z.boolean(),
  inventoryId: z.string().min(1),
  catalogVariantId: z.string().min(1),
  isSellable: z.boolean(),
  quantities: z.object({
    onHand: z.number().int().nonnegative(),
    reserved: z.number().int().nonnegative(),
    allocated: z.number().int().nonnegative(),
    available: z.number().int(),
  }),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});

export type MerchantInventorySellabilityInput = {
  catalogVariantId: string;
  isSellable: boolean;
  reason: string;
  notes?: string;
};

/** Builds the canonical sellability mutation request body. */
export function createMerchantInventorySellabilityRequestBody(
  input: MerchantInventorySellabilityInput,
) {
  return {
    catalogVariantId: input.catalogVariantId,
    isSellable: input.isSellable,
    reason: input.reason,
    metadata: {
      initiatedBy: 'merchant-dashboard',
      notes: input.notes ?? 'Merchant sellability decision',
    },
  };
}

/** Executes an explicit sellability decision and invalidates inventory reads. */
export function useMerchantInventorySellabilityMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MerchantInventorySellabilityInput) =>
      apiClient.post(
        '/inventory/sellability',
        createMerchantInventorySellabilityRequestBody(input),
        { schema: MerchantInventorySellabilityResponseSchema, auth: 'required' },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.all, 'inventory', 'list'],
      });
    },
  });
}

/** Executes a governed stock adjustment and invalidates inventory reads. */
export function useMerchantInventoryAdjustmentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MerchantInventoryAdjustmentInput) => {
      return apiClient.post(
        '/inventory/adjust',
        createMerchantInventoryAdjustmentRequestBody(input),
        { schema: MerchantInventoryAdjustmentResponseSchema, auth: 'required' },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.all, 'inventory', 'list'],
      });
    },
  });
}
