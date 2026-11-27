import { z } from 'zod';
import { TenantIdSchema, ULIDSchema } from '../ids';

export const SearchExplanationSchema = z.object({
  matchedFields: z.array(z.enum(['name', 'description', 'sku', 'category', 'attributes'])),
  rankingFactors: z.array(z.enum(['text_match', 'explicit_filters', 'locale_analysis'])),
  deterministicTieBreaker: z.literal('product_id'),
});
export type SearchExplanation = z.infer<typeof SearchExplanationSchema>;

export const SearchProductResultSchema = z.object({
  entityType: z.literal('product'),
  productId: ULIDSchema,
  tenantId: TenantIdSchema,
  slug: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  status: z.enum(['draft', 'published', 'inactive']),
  categoryIds: z.array(ULIDSchema),
  score: z.number().nonnegative().optional(),
  explanation: SearchExplanationSchema,
});
export type SearchProductResult = z.infer<typeof SearchProductResultSchema>;

export const SearchResultEnvelopeSchema = z.object({
  authoritative: z.literal(false),
  consistency: z.literal('eventual'),
  asOf: z.iso.datetime(),
  warnings: z.array(z.string().max(200)),
  results: z.array(SearchProductResultSchema),
  pagination: z.object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0),
  }),
});
export type SearchResultEnvelope = z.infer<typeof SearchResultEnvelopeSchema>;
