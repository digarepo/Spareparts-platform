import { z } from 'zod';

/**
 * Part number contracts (Domain AO).
 *
 * @remarks
 * - **Authority:** merchant-asserted facts about their own catalog items
 * - **Invariants:** value is stored exactly as asserted for accountability;
 *   the normalized comparison form is derived, never supplied by clients
 */

export const PartNumberKindSchema = z.enum(['oem', 'aftermarket', 'interchange']);
export type PartNumberKind = z.infer<typeof PartNumberKindSchema>;

export const PartNumberSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  variantId: z.string().nullable(),
  kind: PartNumberKindSchema,
  value: z.string().min(1),
  normalizedValue: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PartNumber = z.infer<typeof PartNumberSchema>;

/**
 * Merchant request to attach a part number to a product or variant.
 *
 * @remarks Interchange numbers assert cross-reference equivalence; they are
 * only meaningful when an accountable actor declares them, which this
 * endpoint is.
 */
export const PartNumberDeclareRequestSchema = z.object({
  variantId: z.string().trim().min(1).max(64).optional(),
  kind: PartNumberKindSchema,
  value: z.string().trim().min(1).max(100),
});
export type PartNumberDeclareRequest = z.infer<typeof PartNumberDeclareRequestSchema>;

export const PartNumberListResponseSchema = z.object({
  partNumbers: z.array(PartNumberSchema),
});
export type PartNumberListResponse = z.infer<typeof PartNumberListResponseSchema>;

export const PartNumberMutationResponseSchema = z.object({
  partNumber: PartNumberSchema.nullable(),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type PartNumberMutationResponse = z.infer<typeof PartNumberMutationResponseSchema>;

/**
 * Derives the normalized comparison form: uppercase alphanumeric only.
 *
 * @remarks Normalization exists for equality comparison and search matching.
 * It is deliberately lossy; the asserted value remains the displayable truth.
 */
export function normalizePartNumber(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
