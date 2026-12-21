import { z } from 'zod';

const AdminPolicySettingValueSchema = z.union([
  z.number().nonnegative(),
  z.string().min(1).max(120),
  z.boolean(),
]);

export const AdminPolicySettingSchema = z.object({
  key: z.string().min(1).max(80),
  label: z.string().min(1).max(160),
  value: AdminPolicySettingValueSchema,
  unit: z.enum(['days', 'hours', 'minutes', 'items', 'mode', 'rate', 'ETB']),
});

export const AdminPlatformPolicySchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/),
  name: z.string().min(1).max(160),
  description: z.string().min(1).max(600),
  scope: z.string().min(1).max(600),
  changeManagement: z.literal('deployment'),
  editable: z.literal(false),
  settings: z
    .array(AdminPolicySettingSchema)
    .min(1)
    .max(20)
    .refine(
      (settings) => new Set(settings.map((setting) => setting.key)).size === settings.length,
      'Setting keys must be unique',
    ),
});
export type AdminPlatformPolicy = z.infer<typeof AdminPlatformPolicySchema>;
export const AdminPoliciesListResponseSchema = z.object({
  policies: z.array(AdminPlatformPolicySchema).max(100),
});
export type AdminPoliciesListResponse = z.infer<typeof AdminPoliciesListResponseSchema>;
export const AdminPolicyDetailResponseSchema = z.object({ policy: AdminPlatformPolicySchema });
export type AdminPolicyDetailResponse = z.infer<typeof AdminPolicyDetailResponseSchema>;

export const AdminPolicyDeploymentInputSchema = z.object({
  deploymentRef: z.string().trim().min(1).max(200),
  actor: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(1000),
});
export const AdminPolicyHistoryEntrySchema = AdminPolicyDeploymentInputSchema.extend({
  id: z.string().ulid(),
  correlationId: z.string().ulid(),
  recordedAt: z.iso.datetime(),
  snapshot: AdminPlatformPolicySchema,
});
export const AdminPolicyHistoryResponseSchema = z.object({
  entries: z.array(AdminPolicyHistoryEntrySchema).max(20),
  hasMore: z.boolean(),
  nextCursor: z.string().ulid().nullable(),
});
export type AdminPolicyHistoryResponse = z.infer<typeof AdminPolicyHistoryResponseSchema>;
export type AdminPolicyHistoryEntry = z.infer<typeof AdminPolicyHistoryEntrySchema>;
export const AdminPolicyAuditResponseSchema = z.object({ event: AdminPolicyHistoryEntrySchema });
export const AdminPolicyVersionIdSchema = z.union([z.literal('current'), z.string().ulid()]);
export const AdminPolicyDiffQuerySchema = z
  .object({
    from: AdminPolicyVersionIdSchema,
    to: AdminPolicyVersionIdSchema,
  })
  .refine(({ from, to }) => from !== to, 'Select two different versions');
const PolicyDiffValueSchema = z.union([z.string().max(600), z.number(), z.boolean(), z.null()]);
export const AdminPolicyDiffChangeSchema = z.object({
  path: z.string().min(1).max(300),
  label: z.string().min(1).max(200),
  change: z.enum(['added', 'removed', 'changed']),
  before: PolicyDiffValueSchema,
  after: PolicyDiffValueSchema,
});
export const AdminPolicyDiffVersionSchema = z.object({
  id: AdminPolicyVersionIdSchema,
  label: z.string().min(1).max(200),
  recordedAt: z.iso.datetime().nullable(),
});
export const AdminPolicyDiffResponseSchema = z.object({
  policyId: AdminPlatformPolicySchema.shape.id,
  from: AdminPolicyDiffVersionSchema,
  to: AdminPolicyDiffVersionSchema,
  changes: z.array(AdminPolicyDiffChangeSchema).max(130),
});
export type AdminPolicyDiffChange = z.infer<typeof AdminPolicyDiffChangeSchema>;
export type AdminPolicyDiffResponse = z.infer<typeof AdminPolicyDiffResponseSchema>;
