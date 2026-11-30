import { z } from 'zod';

export const AdminPolicySettingSchema = z.object({
  key: z.string().min(1).max(80),
  label: z.string().min(1).max(160),
  value: z.number().nonnegative(),
  unit: z.enum(['days', 'minutes', 'items']),
});

export const AdminPlatformPolicySchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/),
  name: z.string().min(1).max(160),
  description: z.string().min(1).max(600),
  scope: z.string().min(1).max(600),
  changeManagement: z.literal('deployment'),
  editable: z.literal(false),
  settings: z.array(AdminPolicySettingSchema).min(1).max(20),
});
export type AdminPlatformPolicy = z.infer<typeof AdminPlatformPolicySchema>;
export const AdminPoliciesListResponseSchema = z.object({
  policies: z.array(AdminPlatformPolicySchema).max(100),
});
export type AdminPoliciesListResponse = z.infer<typeof AdminPoliciesListResponseSchema>;
export const AdminPolicyDetailResponseSchema = z.object({ policy: AdminPlatformPolicySchema });
export type AdminPolicyDetailResponse = z.infer<typeof AdminPolicyDetailResponseSchema>;
