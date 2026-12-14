import { z } from 'zod';

/**
 * Storefront-safe product search wire views.
 *
 * @remarks Mirrors the `GET /search/products` envelope contract. Search is
 * non-authoritative discovery (Domain T): hits carry identity and ranking
 * truth only, never pricing or availability. Authoritative product display
 * data is hydrated from the catalog in a separate bounded batch read.
 */

export const SearchProductHitViewSchema = z.object({
  entityType: z.literal('product'),
  productId: z.string().min(1),
  tenantId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(['draft', 'published', 'inactive']),
  categoryIds: z.array(z.string()),
  score: z.number().nonnegative().optional(),
});
export type SearchProductHitView = z.infer<typeof SearchProductHitViewSchema>;

export const SearchEnvelopeViewSchema = z.object({
  /** Always false: search is never a source of truth. */
  authoritative: z.literal(false),
  consistency: z.literal('eventual'),
  asOf: z.string(),
  warnings: z.array(z.string()),
  results: z.array(SearchProductHitViewSchema),
  pagination: z.object({
    /** One-based page index used by the search API. */
    page: z.number().int().min(1),
    limit: z.number().int().min(1),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0),
  }),
});
export type SearchEnvelopeView = z.infer<typeof SearchEnvelopeViewSchema>;
