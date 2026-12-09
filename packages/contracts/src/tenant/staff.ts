import { z } from 'zod';

import { ULIDSchema } from '../ids';
import { AccountIdSchema, RoleCodeSchema } from '../iam/shared/iam.identifiers';
import {
  AdminStaffAccountStatusSchema,
  AdminStaffListQuerySchema,
  AdminStaffListItemSchema,
  AdminStaffRoleSchema,
} from '../admin/staff';

/**
 * Tenant staff contracts.
 *
 * @remarks
 * Tenant staff governance mirrors the platform staff model inside exactly
 * one tenant boundary. Industry alignment (Amazon Seller Central, Shopify,
 * Flipkart Seller Hub): predefined job-function roles, email invitations
 * with the invitee's own credentials, and a protected owner identity.
 */

/** Tenant-scoped staff directory query; identical shape to the platform directory. */
export const TenantStaffListQuerySchema = AdminStaffListQuerySchema;
export type TenantStaffListQuery = z.infer<typeof TenantStaffListQuerySchema>;

/** Bounded paginated tenant staff directory response. */
export const TenantStaffListResponseSchema = z.object({
  staff: z.array(AdminStaffListItemSchema),
  pagination: z.object({
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
  filters: z.object({
    roles: z.array(AdminStaffRoleSchema),
    statuses: z.array(AdminStaffAccountStatusSchema),
  }),
});
export type TenantStaffListResponse = z.infer<typeof TenantStaffListResponseSchema>;

/** Tenant staff detail response: the account plus the tenant roles available for assignment. */
export const TenantStaffDetailResponseSchema = z.object({
  staff: AdminStaffListItemSchema,
  availableRoles: z.array(AdminStaffRoleSchema),
});
export type TenantStaffDetailResponse = z.infer<typeof TenantStaffDetailResponseSchema>;

/**
 * Tenant staff invitation request.
 *
 * @remarks
 * `tenantId` is present only for the platform-provisioned owner bootstrap:
 * platform operations staff inviting the first owner into a tenant. Tenant
 * callers never supply it; their tenant is forced from the verified auth
 * context.
 */
export const TenantStaffInviteRequestSchema = z.object({
  email: z.email().max(255),
  roleCodes: z.array(RoleCodeSchema).min(1).max(10),
  reason: z.string().trim().min(10).max(500),
  tenantId: ULIDSchema.optional(),
});
export type TenantStaffInviteRequest = z.infer<typeof TenantStaffInviteRequestSchema>;

/** Tenant staff invitation response; the raw bearer token is returned exactly once. */
export const TenantStaffInviteResponseSchema = z.object({
  staff: AdminStaffListItemSchema,
  inviteToken: z.string().min(1),
  inviteExpiresAt: z.iso.datetime(),
  inviteEmailQueued: z.boolean(),
  audit: z.object({
    id: ULIDSchema,
    action: z.string().min(1),
    correlationId: z.string().min(1),
    occurredAt: z.iso.datetime(),
  }),
});
export type TenantStaffInviteResponse = z.infer<typeof TenantStaffInviteResponseSchema>;

/** Role assignment or revocation request for one tenant staff account. */
export const TenantStaffRoleMutationRequestSchema = z.object({
  roleCode: RoleCodeSchema,
  reason: z.string().trim().min(10).max(500),
});
export type TenantStaffRoleMutationRequest = z.infer<typeof TenantStaffRoleMutationRequestSchema>;

/** Staff status mutation (disable/reactivate) request. */
export const TenantStaffStatusMutationRequestSchema = z.object({
  reason: z.string().trim().min(10).max(500),
});
export type TenantStaffStatusMutationRequest = z.infer<
  typeof TenantStaffStatusMutationRequestSchema
>;

/** Shared governance-mutation response: the account state plus the audit reference. */
export const TenantStaffMutationResponseSchema = z.object({
  staff: AdminStaffListItemSchema,
  audit: z.object({
    id: ULIDSchema,
    action: z.string().min(1),
    correlationId: z.string().min(1),
    occurredAt: z.iso.datetime(),
  }),
});
export type TenantStaffMutationResponse = z.infer<typeof TenantStaffMutationResponseSchema>;
