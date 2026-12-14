import { z } from 'zod';
import { VehicleSchema } from './vehicle.schema';

/**
 * Fitment edge contracts (Domain AO).
 *
 * @remarks
 * - **Scope:** tenant-asserted, tenant-owned rows
 * - **Authority:** every edge has exactly one accountable asserting actor;
 *   edges are never created by inference, matching, or behavior analysis
 * - **Invariants:** exclusions win over overlapping positive edges; year
 *   subranges never silently broaden beyond the vehicle span; unconfirmed
 *   absence is never presented as incompatibility
 */

export const FitmentEdgeKindSchema = z.enum(['fit', 'exclusion']);
export type FitmentEdgeKind = z.infer<typeof FitmentEdgeKindSchema>;

export const FitmentEdgeSourceSchema = z.enum(['merchant', 'platform']);
export type FitmentEdgeSource = z.infer<typeof FitmentEdgeSourceSchema>;

/**
 * A declared compatibility assertion with its vehicle definition embedded
 * for display. Edges are the only legitimate source of fitment statements.
 */
export const FitmentEdgeSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  vehicleId: z.string().min(1),
  kind: FitmentEdgeKindSchema,
  yearStart: z.number().int().nullable(),
  yearEnd: z.number().int().nullable(),
  source: FitmentEdgeSourceSchema,
  note: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  vehicle: VehicleSchema,
});
export type FitmentEdge = z.infer<typeof FitmentEdgeSchema>;

/**
 * Merchant request to declare a compatibility edge.
 *
 * @remarks
 * - year subranges must both be present or both absent, and must sit inside
 *   the referenced vehicle definition span (service-enforced)
 * - the note is bounded evidence context, never marketing copy
 */
export const FitmentEdgeDeclareRequestSchema = z
  .object({
    vehicleId: z.string().trim().min(1).max(64),
    kind: FitmentEdgeKindSchema,
    yearStart: z.number().int().min(1900).max(2100).optional(),
    yearEnd: z.number().int().min(1900).max(2100).optional(),
    note: z.string().trim().min(1).max(500).optional(),
  })
  .refine((value) => (value.yearStart === undefined) === (value.yearEnd === undefined), {
    message: 'yearStart and yearEnd must be provided together',
    path: ['yearEnd'],
  })
  .refine(
    (value) =>
      value.yearStart === undefined ||
      value.yearEnd === undefined ||
      value.yearStart <= value.yearEnd,
    { message: 'yearStart must not exceed yearEnd', path: ['yearEnd'] },
  );
export type FitmentEdgeDeclareRequest = z.infer<typeof FitmentEdgeDeclareRequestSchema>;

/**
 * Tenant edge listing for one product, including surfaced conflicts.
 *
 * @remarks A conflict is an exclusion overlapping a positive edge for the
 * same vehicle definition. The exclusion wins for buyer evaluation; the
 * conflict is surfaced here so the asserting merchant can correct the data
 * rather than the platform silently resolving it.
 */
export const FitmentConflictSchema = z.object({
  vehicleId: z.string().min(1),
  fitEdgeId: z.string().min(1),
  exclusionEdgeId: z.string().min(1),
});
export type FitmentConflict = z.infer<typeof FitmentConflictSchema>;

export const TenantFitmentEdgeListResponseSchema = z.object({
  edges: z.array(FitmentEdgeSchema),
  conflicts: z.array(FitmentConflictSchema),
});
export type TenantFitmentEdgeListResponse = z.infer<typeof TenantFitmentEdgeListResponseSchema>;

/**
 * Buyer-facing evaluation states. The three states are visually and
 * semantically separate by contract: declared fit, declared exclusion, and
 * unconfirmed absence, which is never evidence of incompatibility.
 */
export const FitmentEvaluationStateSchema = z.enum(['fit', 'excluded', 'unconfirmed']);
export type FitmentEvaluationState = z.infer<typeof FitmentEvaluationStateSchema>;

/**
 * Public fitment projection for one product. Without a vehicle context the
 * evaluation is null and only declared edges are exposed for published
 * products. With a vehicle context the service evaluates the edges covering
 * that vehicle and optional year.
 */
export const PublicProductFitmentSchema = z.object({
  productId: z.string().min(1),
  evaluation: FitmentEvaluationStateSchema.nullable(),
  edges: z.array(FitmentEdgeSchema),
});
export type PublicProductFitment = z.infer<typeof PublicProductFitmentSchema>;

/**
 * Tier-2 relatedness query and response (Domain AO). Products with a
 * declared fit for one vehicle, derived exclusively from explicit edges
 * with exclusion precedence applied. The response carries identities only:
 * display truth hydrates from the authoritative catalog exactly like
 * search hits, and the result is discovery input rather than a fitment
 * statement.
 */
export const PublicVehicleFitProductsQuerySchema = z.object({
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  excludeProductId: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(24).optional().default(8),
});
export type PublicVehicleFitProductsQuery = z.infer<typeof PublicVehicleFitProductsQuerySchema>;

export const PublicVehicleFitProductsResponseSchema = z.object({
  productIds: z.array(z.string().min(1)),
});
export type PublicVehicleFitProductsResponse = z.infer<
  typeof PublicVehicleFitProductsResponseSchema
>;

/**
 * Public evaluation query: vehicle context for three-state evaluation.
 */
export const PublicFitmentQuerySchema = z
  .object({
    vehicleId: z.string().trim().min(1).max(64).optional(),
    year: z.coerce.number().int().min(1900).max(2100).optional(),
  })
  .refine((value) => value.year === undefined || value.vehicleId !== undefined, {
    message: 'year requires vehicleId',
    path: ['year'],
  });
export type PublicFitmentQuery = z.infer<typeof PublicFitmentQuerySchema>;

/**
 * Tenant mutation response envelope consistent with catalog governance:
 * mutations always return audit and correlation references.
 */
export const FitmentMutationResponseSchema = z.object({
  edge: FitmentEdgeSchema.nullable(),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type FitmentMutationResponse = z.infer<typeof FitmentMutationResponseSchema>;
