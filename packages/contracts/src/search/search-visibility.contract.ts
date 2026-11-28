import { z } from 'zod';
import { TenantIdSchema } from '../ids';

export const SearchVisibilityScopeSchema = z.enum(['customer', 'tenant', 'platform']);
export type SearchVisibilityScope = z.infer<typeof SearchVisibilityScopeSchema>;

export const SearchVisibilityContextSchema = z
  .object({
    scope: SearchVisibilityScopeSchema,
    actorId: z.string().min(1).max(128),
    tenantId: TenantIdSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.scope === 'tenant' && !value.tenantId) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenantId'],
        message: 'tenantId is required for tenant search visibility',
      });
    }
    if (value.scope !== 'tenant' && value.tenantId) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenantId'],
        message: 'tenantId is only valid for tenant search visibility',
      });
    }
  });
export type SearchVisibilityContext = z.infer<typeof SearchVisibilityContextSchema>;
