import { z } from 'zod';

export const PlatformAuthScopeSchema = z.enum(['platform', 'tenant', 'customer']);

export const PlatformAuthValidationResponseSchema = z
  .object({
    valid: z.boolean(),
    user: z
      .object({
        identityId: z.string().min(1),
        accountId: z.string().min(1),
        scope: PlatformAuthScopeSchema,
        tenantId: z.string().optional(),
        roles: z.array(z.string().min(1)).optional(),
        permissions: z.array(z.string().min(1)).optional(),
        mustChangePassword: z.boolean().optional(),
        mustEnrollMfa: z.boolean().optional(),
        mustCompleteProfile: z.boolean().optional(),
      })
      .optional(),
  })
  .superRefine((payload, context) => {
    if (payload.valid && !payload.user) {
      context.addIssue({
        code: 'custom',
        path: ['user'],
        message: 'A valid authentication response must include the authenticated user.',
      });
    }

    if (payload.user?.scope === 'tenant' && !payload.user.tenantId) {
      context.addIssue({
        code: 'custom',
        path: ['user', 'tenantId'],
        message: 'Tenant-scoped authentication must include a tenant identifier.',
      });
    }
  });

export type PlatformAuthValidationResponse = z.infer<typeof PlatformAuthValidationResponseSchema>;
