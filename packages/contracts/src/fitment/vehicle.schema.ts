import { z } from 'zod';

/**
 * Vehicle reference contracts (Domain AO).
 *
 * @remarks
 * - **Scope:** platform reference data
 * - **Authority:** platform governance only; never tenant-owned
 * - **Invariants:** empty-string sentinels make "unspecified" a single
 *   comparable value for generation and marketVariant; corrections create
 *   refined definitions rather than rewriting referenced history
 */

const yearBound = z.number().int().min(1900).max(2100);

/**
 * Shared vehicle definition as exposed to every actor that interprets fitment.
 */
export const VehicleSchema = z.object({
  id: z.string().min(1),
  make: z.string().min(1).max(100),
  model: z.string().min(1).max(100),
  generation: z.string().max(100),
  yearStart: yearBound,
  yearEnd: yearBound,
  marketVariant: z.string().max(100),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Vehicle = z.infer<typeof VehicleSchema>;

/**
 * Platform request to create a vehicle definition.
 *
 * @remarks The service rejects exact duplicates because uniqueness covers the
 * full definition tuple, and rejects inverted year ranges.
 */
export const VehicleCreateRequestSchema = z
  .object({
    make: z.string().trim().min(1).max(100),
    model: z.string().trim().min(1).max(100),
    generation: z.string().trim().max(100).default(''),
    yearStart: yearBound,
    yearEnd: yearBound,
    marketVariant: z.string().trim().max(100).default(''),
  })
  .refine((value) => value.yearStart <= value.yearEnd, {
    message: 'yearStart must not exceed yearEnd',
    path: ['yearEnd'],
  });
export type VehicleCreateRequest = z.infer<typeof VehicleCreateRequestSchema>;

/**
 * Platform request to refine a vehicle definition.
 *
 * @remarks Refinement is only safe before edges reference the definition or
 * when it widens descriptive detail without invalidating existing assertions.
 * Year range changes are validated against referencing edges by the service.
 */
export const VehicleUpdateRequestSchema = z
  .object({
    make: z.string().trim().min(1).max(100).optional(),
    model: z.string().trim().min(1).max(100).optional(),
    generation: z.string().trim().max(100).optional(),
    yearStart: yearBound.optional(),
    yearEnd: yearBound.optional(),
    marketVariant: z.string().trim().max(100).optional(),
  })
  .refine(
    (value) =>
      value.yearStart === undefined ||
      value.yearEnd === undefined ||
      value.yearStart <= value.yearEnd,
    { message: 'yearStart must not exceed yearEnd', path: ['yearEnd'] },
  );
export type VehicleUpdateRequest = z.infer<typeof VehicleUpdateRequestSchema>;

/**
 * Public vehicle reference list query. Browsing is bounded and optionally
 * filtered by make/model text for selector typeahead.
 */
export const VehicleListQuerySchema = z.object({
  make: z.string().trim().min(1).max(100).optional(),
  model: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type VehicleListQuery = z.infer<typeof VehicleListQuerySchema>;

export const VehicleListResponseSchema = z.object({
  vehicles: z.array(VehicleSchema),
  total: z.number().int().min(0),
});
export type VehicleListResponse = z.infer<typeof VehicleListResponseSchema>;
