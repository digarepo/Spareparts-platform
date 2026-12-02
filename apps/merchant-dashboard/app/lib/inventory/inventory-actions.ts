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
  reasonCode: 'restock' | 'correction' | 'damage' | 'shrinkage' | 'return';
  notes?: string;
};


/** Builds the canonical adjustment request body. Tenant identity is never client-supplied. */
export function createMerchantInventoryAdjustmentRequestBody(input: MerchantInventoryAdjustmentInput) {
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
