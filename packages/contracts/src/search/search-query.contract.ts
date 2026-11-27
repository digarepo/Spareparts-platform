import { z } from 'zod';
import { ULIDSchema } from '../ids';

export const SearchSortSchema = z.enum(['relevance', 'name_asc', 'name_desc', 'newest']);
export type SearchSort = z.infer<typeof SearchSortSchema>;

export const SearchAttributeFiltersSchema = z
  .record(
    z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9_]+$/),
    z.array(z.string().min(1).max(100)).min(1).max(10),
  )
  .refine((value) => Object.keys(value).length <= 10, {
    message: 'At most 10 attribute filters are allowed',
  });
export type SearchAttributeFilters = z.infer<typeof SearchAttributeFiltersSchema>;

export const SearchQuerySchema = z
  .object({
    query: z.string().trim().max(200).optional().default(''),
    categoryIds: z.array(ULIDSchema).max(20).optional().default([]),
    attributes: SearchAttributeFiltersSchema.optional().default({}),
    page: z.number().int().min(1).max(1000).optional().default(1),
    limit: z.number().int().min(1).max(50).optional().default(20),
    sort: SearchSortSchema.optional().default('relevance'),
  })
  .superRefine((value, ctx) => {
    if (!value.query && value.sort === 'relevance' && value.categoryIds.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: 'A query or explicit category filter is required for relevance search',
      });
    }
  });
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const SearchQueryInputSchema = z.object({
  query: z.string().trim().max(200).optional(),
  categoryIds: z.array(ULIDSchema).max(20).optional(),
  attributes: SearchAttributeFiltersSchema.optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  sort: SearchSortSchema.optional(),
});
export type SearchQueryInput = z.input<typeof SearchQuerySchema>;
