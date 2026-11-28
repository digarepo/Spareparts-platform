import { z } from 'zod';
import { TenantIdSchema, ULIDSchema } from '../ids';

export const SearchGovernanceScopeSchema = z.enum(['global', 'tenant']);
export type SearchGovernanceScope = z.infer<typeof SearchGovernanceScopeSchema>;

const governanceBase = {
  reason: z.string().trim().min(3).max(500),
};

export const SearchSynonymMutationSchema = z
  .object({
    ...governanceBase,
    scope: SearchGovernanceScopeSchema,
    tenantId: TenantIdSchema.optional(),
    key: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[a-z0-9][a-z0-9_-]*$/),
    terms: z.array(z.string().trim().min(1).max(100)).min(2).max(10),
  })
  .superRefine((value, ctx) => {
    if (value.scope === 'tenant' && !value.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['tenantId'], message: 'tenantId is required' });
    }
    if (value.scope === 'global' && value.tenantId) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenantId'],
        message: 'tenantId is forbidden for global config',
      });
    }
    if (new Set(value.terms.map((term) => term.toLowerCase())).size !== value.terms.length) {
      ctx.addIssue({ code: 'custom', path: ['terms'], message: 'terms must be unique' });
    }
  });
export type SearchSynonymMutation = z.infer<typeof SearchSynonymMutationSchema>;

export const SearchWeightMutationSchema = z
  .object({
    ...governanceBase,
    scope: SearchGovernanceScopeSchema,
    tenantId: TenantIdSchema.optional(),
    key: z.literal('product_field_weights'),
    weights: z
      .object({
        name: z.number().min(0).max(10).optional(),
        description: z.number().min(0).max(10).optional(),
        sku: z.number().min(0).max(10).optional(),
        category: z.number().min(0).max(10).optional(),
        attributes: z.number().min(0).max(10).optional(),
      })
      .refine((value) => Object.values(value).some((weight) => weight !== undefined), {
        message: 'At least one field weight is required',
      }),
  })
  .superRefine((value, ctx) => {
    if (value.scope === 'tenant' && !value.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['tenantId'], message: 'tenantId is required' });
    }
    if (value.scope === 'global' && value.tenantId) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenantId'],
        message: 'tenantId is forbidden for global config',
      });
    }
  });
export type SearchWeightMutation = z.infer<typeof SearchWeightMutationSchema>;

export const SearchReindexRequestSchema = z.object({
  ...governanceBase,
  entityType: z.literal('product').optional().default('product'),
});
export type SearchReindexRequest = z.infer<typeof SearchReindexRequestSchema>;

export const SearchConfigMutationResponseSchema = z.object({
  id: ULIDSchema,
  scope: SearchGovernanceScopeSchema,
  tenantId: TenantIdSchema.optional(),
  configType: z.enum(['synonym', 'weight']),
  key: z.string(),
  version: z.number().int().min(1),
  status: z.literal('active'),
});
export type SearchConfigMutationResponse = z.infer<typeof SearchConfigMutationResponseSchema>;

export const SearchIndexStatusSchema = z.object({
  indexes: z.array(
    z.object({
      id: ULIDSchema,
      indexName: z.string(),
      entityType: z.string(),
      version: z.number().int().min(1),
      mappingHash: z.string(),
      active: z.boolean(),
      rebuildState: z.enum(['building', 'ready', 'failed']),
      lastRebuildAt: z.iso.datetime().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  warnings: z.array(z.string()),
});
export type SearchIndexStatus = z.infer<typeof SearchIndexStatusSchema>;

export const SearchReindexResponseSchema = z.object({
  indexName: z.string(),
  version: z.number().int().min(1),
  indexedDocuments: z.number().int().min(0),
  sourceDocuments: z.number().int().min(0),
  state: z.enum(['ready', 'failed']),
});
export type SearchReindexResponse = z.infer<typeof SearchReindexResponseSchema>;
