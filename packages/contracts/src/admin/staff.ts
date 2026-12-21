import { z } from 'zod';

import { CorrelationIdSchema, ULIDSchema } from '../ids';
import { AccountIdSchema, RoleCodeSchema } from '../iam/shared/iam.identifiers';

/** Account lifecycle states currently surfaced for platform staff. */
export const AdminStaffAccountStatusSchema = z.enum(['active', 'suspended', 'closed']);
export type AdminStaffAccountStatus = z.infer<typeof AdminStaffAccountStatusSchema>;

/** Query-string contract for the bounded platform staff directory. */
export const AdminStaffListQuerySchema = z.object({
  q: z.string().trim().min(1).max(255).optional(),
  role: RoleCodeSchema.optional(),
  status: AdminStaffAccountStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  page_size: z.coerce
    .number()
    .int()
    .refine((value) => [10, 20, 50].includes(value), {
      message: 'Expected page_size to be one of 10, 20, or 50',
    })
    .default(10),
});
export type AdminStaffListQuery = z.infer<typeof AdminStaffListQuerySchema>;

/** Minimal platform role option exposed for staff filtering and presentation. */
export const AdminStaffRoleSchema = z.object({
  code: RoleCodeSchema,
  name: z.string().min(1).max(160),
});
export type AdminStaffRole = z.infer<typeof AdminStaffRoleSchema>;

/** Platform-safe staff summary row exposed only behind `view:staff`. */
export const AdminStaffListItemSchema = z.object({
  id: AccountIdSchema,
  email: z.email().max(255),
  /** Profile names joined when set; null until the staff member completes their profile. */
  displayName: z.string().max(200).nullable(),
  roles: z.array(AdminStaffRoleSchema),
  status: AdminStaffAccountStatusSchema,
  createdAt: z.iso.datetime(),
  lastLoginAt: z.iso.datetime().nullable(),
});
export type AdminStaffListItem = z.infer<typeof AdminStaffListItemSchema>;

/** Bounded paginated response contract for the platform staff directory. */
export const AdminStaffListResponseSchema = z.object({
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
export type AdminStaffListResponse = z.infer<typeof AdminStaffListResponseSchema>;

/** Path parameters for one platform staff detail lookup. */
export const AdminStaffDetailParamsSchema = z.object({
  staffId: AccountIdSchema,
});
export type AdminStaffDetailParams = z.infer<typeof AdminStaffDetailParamsSchema>;

/** One platform role assignment with its recorded governance metadata. */
export const AdminStaffRoleAssignmentSchema = z.object({
  role: AdminStaffRoleSchema,
  assignedAt: z.iso.datetime(),
  assignedBy: z.string().min(1).max(160),
  reason: z.string().max(500).nullable(),
});
export type AdminStaffRoleAssignment = z.infer<typeof AdminStaffRoleAssignmentSchema>;

/** One recent access event for the staff account; no credentials or session material are exposed. */
export const AdminStaffAccessEventSchema = z.object({
  eventType: z.string().min(1).max(80),
  success: z.boolean(),
  occurredAt: z.iso.datetime(),
  failureReason: z.string().max(255).nullable(),
});
export type AdminStaffAccessEvent = z.infer<typeof AdminStaffAccessEventSchema>;

/** Platform-safe staff detail response with assignment metadata and bounded access history. */
export const AdminStaffDetailResponseSchema = z.object({
  staff: AdminStaffListItemSchema,
  /** Self-maintained profile fields for support/admin attribution. */
  profile: z
    .object({
      phone: z.string().max(32).nullable(),
      jobTitle: z.string().max(80).nullable(),
      updatedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  roles: z.array(AdminStaffRoleAssignmentSchema),
  availableRoles: z.array(AdminStaffRoleSchema),
  accessEvents: z.array(AdminStaffAccessEventSchema).max(10),
});
export type AdminStaffDetailResponse = z.infer<typeof AdminStaffDetailResponseSchema>;

/** Platform governance request for adding or removing one platform role on a staff account. */
export const AdminStaffRoleUpdateRequestSchema = z.object({
  action: z.enum(['add', 'remove']),
  roleCode: RoleCodeSchema,
  reason: z.string().trim().min(8).max(500),
});
export type AdminStaffRoleUpdateRequest = z.infer<typeof AdminStaffRoleUpdateRequestSchema>;

/** Result of one staff role governance action plus its durable audit reference. */
export const AdminStaffRoleUpdateResponseSchema = z.object({
  roles: z.array(AdminStaffRoleAssignmentSchema),
  audit: z.object({
    id: ULIDSchema,
    action: z.enum(['assign_staff_role', 'revoke_staff_role']),
    roleCode: RoleCodeSchema,
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminStaffRoleUpdateResponse = z.infer<typeof AdminStaffRoleUpdateResponseSchema>;

/** Platform governance request for changing one staff account lifecycle status. */
export const AdminStaffStatusUpdateRequestSchema = z.object({
  status: z.enum(['active', 'suspended']),
  reason: z.string().trim().min(8).max(500),
});
export type AdminStaffStatusUpdateRequest = z.infer<typeof AdminStaffStatusUpdateRequestSchema>;

/** Result of one staff lifecycle transition plus its durable audit reference. */
export const AdminStaffStatusUpdateResponseSchema = z.object({
  staff: AdminStaffListItemSchema,
  audit: z.object({
    id: ULIDSchema,
    action: z.enum(['suspend_staff_account', 'reactivate_staff_account']),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminStaffStatusUpdateResponse = z.infer<typeof AdminStaffStatusUpdateResponseSchema>;

/** Platform governance request for revoking every active session of one staff account. */
export const AdminStaffSessionsRevokeRequestSchema = z.object({
  reason: z.string().trim().min(8).max(500),
});
export type AdminStaffSessionsRevokeRequest = z.infer<typeof AdminStaffSessionsRevokeRequestSchema>;

/** Result of one staff session-revocation action plus its durable audit reference. */
export const AdminStaffSessionsRevokeResponseSchema = z.object({
  revokedSessionCount: z.number().int().nonnegative(),
  audit: z.object({
    id: ULIDSchema,
    action: z.literal('revoke_staff_sessions'),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminStaffSessionsRevokeResponse = z.infer<
  typeof AdminStaffSessionsRevokeResponseSchema
>;

/** Platform governance request for inviting one new platform staff account. */
export const AdminStaffInviteRequestSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(255)),
  roleCodes: z.array(RoleCodeSchema).min(1),
  reason: z.string().trim().min(8).max(500),
});
export type AdminStaffInviteRequest = z.infer<typeof AdminStaffInviteRequestSchema>;

/**
 * Result of one staff invitation plus its durable audit reference.
 *
 * @remarks `inviteToken` is returned exactly once; the inviting administrator
 * relays the acceptance link ({origin}/invite/accept?token=...) to the staff
 * member when email delivery is unavailable or fails. The account holds no
 * credential until the link is accepted. `inviteEmailQueued` reports whether
 * the invite email was handed to the configured mail provider — false means
 * the link must be relayed manually.
 */
export const AdminStaffInviteResponseSchema = z.object({
  staff: AdminStaffListItemSchema,
  inviteToken: z.string().min(32).max(512),
  inviteExpiresAt: z.iso.datetime(),
  inviteEmailQueued: z.boolean(),
  audit: z.object({
    id: ULIDSchema,
    action: z.literal('invite_staff_account'),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminStaffInviteResponse = z.infer<typeof AdminStaffInviteResponseSchema>;

/** Filterable staff access event type identifier (bounded, not a closed enum). */
export const AdminStaffAccessEventTypeSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9_]+$/i);

/** Query-string contract for the paginated staff access-events surface. */
export const AdminStaffAccessEventsQuerySchema = z.object({
  event_type: AdminStaffAccessEventTypeSchema.optional(),
  outcome: z.enum(['success', 'failure']).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  page_size: z.coerce
    .number()
    .int()
    .refine((value) => [10, 20, 50].includes(value), {
      message: 'Expected page_size to be one of 10, 20, or 50',
    })
    .default(10),
});
export type AdminStaffAccessEventsQuery = z.infer<typeof AdminStaffAccessEventsQuerySchema>;

/** One safe access-event entry for compliance and incident-response review. */
export const AdminStaffAccessEventEntrySchema = z.object({
  id: z.string().trim().min(1).max(64),
  eventType: z.string().trim().min(1).max(80),
  success: z.boolean(),
  occurredAt: z.iso.datetime(),
  failureReason: z.string().max(255).nullable(),
  sessionId: z.string().trim().min(1).max(64).nullable(),
  ipAddress: z.string().trim().min(1).max(64).nullable(),
  userAgent: z.string().trim().min(1).max(512).nullable(),
});
export type AdminStaffAccessEventEntry = z.infer<typeof AdminStaffAccessEventEntrySchema>;

/** Paginated response contract for one staff account's access events. */
export const AdminStaffAccessEventsResponseSchema = z.object({
  events: z.array(AdminStaffAccessEventEntrySchema),
  pagination: z.object({
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
  filters: z.object({
    eventTypes: z.array(z.string().min(1).max(80)),
  }),
});
export type AdminStaffAccessEventsResponse = z.infer<typeof AdminStaffAccessEventsResponseSchema>;

/**
 * Platform governance request for resetting one staff account password.
 *
 * @remarks
 * Credential-affecting recovery operation: requires step-up authentication
 * with the operator's own current password, verified server-side against the
 * acting account at request time. The step-up secret is never persisted,
 * logged, or included in any audit record.
 */
export const AdminStaffPasswordResetRequestSchema = z.object({
  reason: z.string().trim().min(8).max(500),
  stepUpPassword: z.string().min(1).max(128),
  stepUpMfaCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
export type AdminStaffPasswordResetRequest = z.infer<typeof AdminStaffPasswordResetRequestSchema>;

/**
 * Result of one staff password-reset action plus its durable audit reference.
 *
 * @remarks
 * The temporary password is returned exactly once for out-of-band delivery;
 * the credential is flagged `mustChange` and every active session is revoked.
 */
export const AdminStaffPasswordResetResponseSchema = z.object({
  temporaryPassword: z.string().min(1),
  revokedSessionCount: z.number().int().nonnegative(),
  audit: z.object({
    id: ULIDSchema,
    action: z.literal('reset_staff_password'),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminStaffPasswordResetResponse = z.infer<typeof AdminStaffPasswordResetResponseSchema>;

/**
 * Request to reset a staff member's MFA enrollment.
 *
 * @remarks
 * Used when a member loses their authenticator. The member's MFA is
 * disabled and every session is revoked; they re-enroll after signing in.
 * The action requires typed email confirmation, step-up authentication with
 * the operator's own current password, plus an explicit reason. The step-up
 * secret is never persisted, logged, or included in any audit record.
 */
export const AdminStaffMfaResetRequestSchema = z.object({
  confirmEmail: z.email(),
  reason: z.string().trim().min(8).max(500),
  stepUpPassword: z.string().min(1).max(128),
  stepUpMfaCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
export type AdminStaffMfaResetRequest = z.infer<typeof AdminStaffMfaResetRequestSchema>;

/**
 * Result of one staff MFA-reset action plus its durable audit reference.
 */
export const AdminStaffMfaResetResponseSchema = z.object({
  mfaWasEnabled: z.boolean(),
  revokedSessionCount: z.number().int().nonnegative(),
  audit: z.object({
    id: ULIDSchema,
    action: z.literal('reset_staff_mfa'),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminStaffMfaResetResponse = z.infer<typeof AdminStaffMfaResetResponseSchema>;
