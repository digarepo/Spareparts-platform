import { z } from 'zod';
import { TaxonomyIdSchema } from './taxonomy.schema';

/**
 * Platform shared-taxonomy governance contracts.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** platform governance only; tenants never write shared nodes
 * - **Invariants:** shared nodes have no owning tenant; soft deletion
 *   preserves historical classification meaning and is visible to operators
 */

/**
 * Shared taxonomy node as exposed on the platform administration surface.
 *
 * @remarks Extends the tenant-facing node shape with the operational fields
 * operators need: sibling ordering, lifecycle state, and audit timestamps.
 */
export const AdminTaxonomyNodeSchema = z.object({
  id: TaxonomyIdSchema,
  parentId: TaxonomyIdSchema.nullable(),
  label: z.string().min(1).max(255),
  sortOrder: z.number().int().nullable(),
  metadata: z.record(z.string(), z.unknown().optional()),
  isPlatformOwned: z.literal(true),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminTaxonomyNode = z.infer<typeof AdminTaxonomyNodeSchema>;

/** Flat list of shared nodes; clients construct the tree. */
export const AdminTaxonomyListResponseSchema = z.object({
  taxonomies: z.array(AdminTaxonomyNodeSchema),
  total: z.number().int().min(0),
});
export type AdminTaxonomyListResponse = z.infer<typeof AdminTaxonomyListResponseSchema>;

/** Governed creation payload for a shared taxonomy node. */
export const AdminTaxonomyCreateRequestSchema = z.object({
  parentId: TaxonomyIdSchema.nullable(),
  label: z.string().trim().min(1).max(255),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  metadata: z.record(z.string(), z.unknown().optional()).optional(),
});
export type AdminTaxonomyCreateRequest = z.infer<typeof AdminTaxonomyCreateRequestSchema>;

/** Governed refinement payload; ownership and tenancy are immutable. */
export const AdminTaxonomyUpdateRequestSchema = z.object({
  parentId: TaxonomyIdSchema.nullable().optional(),
  label: z.string().trim().min(1).max(255).optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  metadata: z.record(z.string(), z.unknown().optional()).optional(),
});
export type AdminTaxonomyUpdateRequest = z.infer<typeof AdminTaxonomyUpdateRequestSchema>;

/** Governed mutation outcome with audit and correlation references. */
export const AdminTaxonomyMutationResponseSchema = z.object({
  taxonomy: AdminTaxonomyNodeSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type AdminTaxonomyMutationResponse = z.infer<typeof AdminTaxonomyMutationResponseSchema>;
