import { z } from 'zod';

export const PlatformAuthValidationResponseSchema = z.object({
  valid: z.boolean(),
  user: z
    .object({
      identityId: z.string().min(1),
      accountId: z.string().min(1),
      scope: z.string().min(1),
      tenantId: z.string().optional(),
      roles: z.array(z.string().min(1)).optional(),
      permissions: z.array(z.string().min(1)).optional(),
    })
    .optional(),
});

export type PlatformAuthValidationResponse = z.infer<typeof PlatformAuthValidationResponseSchema>;
