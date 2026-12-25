/**
 * Tenant confirmation policy contracts (P05 shadow mode).
 *
 * The opt-in is real tenant configuration; enforcement does not exist in
 * this release, and the response contract says so explicitly so no client
 * can silently imply automatic confirmation is live.
 */

import { z } from 'zod';

/** Tenant automatic-confirmation opt-in state. */
export const TenantConfirmationPreferencesResponseSchema = z
  .object({
    automaticConfirmationOptIn: z.boolean(),
    /** Shadow-policy posture is honest about enforcement not existing yet. */
    enforcementActive: z.literal(false),
  })
  .strict();
export type TenantConfirmationPreferencesResponse = z.infer<
  typeof TenantConfirmationPreferencesResponseSchema
>;

export const UpdateTenantConfirmationPreferencesRequestSchema = z
  .object({
    automaticConfirmationOptIn: z.boolean(),
  })
  .strict();
export type UpdateTenantConfirmationPreferencesRequest = z.infer<
  typeof UpdateTenantConfirmationPreferencesRequestSchema
>;
