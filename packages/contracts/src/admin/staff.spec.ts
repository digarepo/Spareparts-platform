import { describe, expect, it } from 'vitest';

import {
  AdminStaffAccessEventsQuerySchema,
  AdminStaffAccessEventsResponseSchema,
  AdminStaffDetailResponseSchema,
  AdminStaffInviteRequestSchema,
  AdminStaffInviteResponseSchema,
  AdminStaffListQuerySchema,
  AdminStaffListResponseSchema,
  AdminStaffRoleUpdateRequestSchema,
  AdminStaffRoleUpdateResponseSchema,
  AdminStaffSessionsRevokeRequestSchema,
  AdminStaffSessionsRevokeResponseSchema,
  AdminStaffStatusUpdateRequestSchema,
  AdminStaffStatusUpdateResponseSchema,
} from './staff';

describe('admin staff contracts', () => {
  it('normalizes bounded staff-list query parameters', () => {
    expect(
      AdminStaffListQuerySchema.parse({
        q: '  platform.admin@spareparts.local ',
        role: 'platform_admin',
        status: 'active',
        page: '2',
        page_size: '20',
      }),
    ).toEqual({
      q: 'platform.admin@spareparts.local',
      role: 'platform_admin',
      status: 'active',
      page: 2,
      page_size: 20,
    });
  });

  it('rejects unsupported status and page-size values', () => {
    expect(AdminStaffListQuerySchema.safeParse({ status: 'disabled' }).success).toBe(false);
    expect(AdminStaffListQuerySchema.safeParse({ page_size: 15 }).success).toBe(false);
  });

  it('validates the platform-safe staff-list response', () => {
    expect(
      AdminStaffListResponseSchema.safeParse({
        staff: [
          {
            id: '01M8JBT2VY64A0HG40AY1SN3NF',
            email: 'platform.admin@spareparts.local',
            displayName: 'Platform Admin',
            roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
            status: 'active',
            createdAt: '2026-11-20T10:20:30.000Z',
            lastLoginAt: '2026-11-29T10:20:30.000Z',
          },
        ],
        pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
        filters: {
          roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
          statuses: ['active', 'suspended', 'closed'],
        },
      }).success,
    ).toBe(true);
  });

  it('rejects staff rows containing unsupported sensitive profile fields', () => {
    const result = AdminStaffListResponseSchema.safeParse({
      staff: [
        {
          id: '01M8JBT2VY64A0HG40AY1SN3NF',
          email: 'platform.admin@spareparts.local',
          displayName: null,
          passwordHash: 'must-not-appear',
          roles: [],
          status: 'active',
          createdAt: '2026-11-20T10:20:30.000Z',
          lastLoginAt: null,
        },
      ],
      pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
      filters: { roles: [], statuses: ['active', 'suspended', 'closed'] },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.staff[0]).not.toHaveProperty('passwordHash');
    }
  });

  it('validates the platform-safe staff detail response', () => {
    expect(
      AdminStaffDetailResponseSchema.safeParse({
        staff: {
          id: '01M8JBT2VY64A0HG40AY1SN3NF',
          email: 'platform.admin@spareparts.local',
          displayName: 'Platform Admin',
          roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
          status: 'active',
          createdAt: '2026-11-20T10:20:30.000Z',
          lastLoginAt: '2026-11-29T10:20:30.000Z',
        },
        profile: {
          phone: '+251911223344',
          jobTitle: 'Platform administrator',
          updatedAt: '2026-11-29T10:20:30.000Z',
        },
        roles: [
          {
            role: { code: 'platform_admin', name: 'Platform administrator' },
            assignedAt: '2026-11-21T10:20:30.000Z',
            assignedBy: '01M8JBT2VY64A0HG40AY1SN3NF',
            reason: 'Local development integration seed',
          },
        ],
        availableRoles: [{ code: 'platform_auditor', name: 'Platform Auditor' }],
        accessEvents: [
          {
            eventType: 'login_success',
            success: true,
            occurredAt: '2026-11-29T10:20:30.000Z',
            failureReason: null,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('enforces the bounded staff role governance request', () => {
    expect(
      AdminStaffRoleUpdateRequestSchema.safeParse({
        action: 'add',
        roleCode: 'platform_auditor',
        reason: 'Temporary audit access granted',
      }).success,
    ).toBe(true);
    expect(
      AdminStaffRoleUpdateRequestSchema.safeParse({
        action: 'update',
        roleCode: 'platform_auditor',
        reason: 'Temporary audit access granted',
      }).success,
    ).toBe(false);
    expect(
      AdminStaffRoleUpdateRequestSchema.safeParse({
        action: 'add',
        roleCode: 'platform_auditor',
        reason: 'short',
      }).success,
    ).toBe(false);
  });

  it('validates the staff role update response audit envelope', () => {
    expect(
      AdminStaffRoleUpdateResponseSchema.safeParse({
        roles: [],
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'revoke_staff_role',
          roleCode: 'platform_admin',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-29T10:20:31.000Z',
        },
      }).success,
    ).toBe(true);
  });

  it('enforces the bounded staff lifecycle governance request', () => {
    expect(
      AdminStaffStatusUpdateRequestSchema.safeParse({
        status: 'suspended',
        reason: 'Access review for lifecycle verification',
      }).success,
    ).toBe(true);
    expect(
      AdminStaffStatusUpdateRequestSchema.safeParse({
        status: 'closed',
        reason: 'Access review for lifecycle verification',
      }).success,
    ).toBe(false);
    expect(
      AdminStaffStatusUpdateRequestSchema.safeParse({
        status: 'active',
        reason: 'short',
      }).success,
    ).toBe(false);
  });

  it('validates the staff status update response audit envelope', () => {
    expect(
      AdminStaffStatusUpdateResponseSchema.safeParse({
        staff: {
          id: '01M8JBT2VY64A0HG40AY1SN3NF',
          email: 'platform.admin@spareparts.local',
          displayName: 'Platform Admin',
          roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
          status: 'suspended',
          createdAt: '2026-11-20T10:20:30.000Z',
          lastLoginAt: '2026-11-29T10:20:30.000Z',
        },
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'suspend_staff_account',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-30T10:20:31.000Z',
        },
      }).success,
    ).toBe(true);
  });

  it('enforces the staff session-revocation governance request', () => {
    expect(
      AdminStaffSessionsRevokeRequestSchema.safeParse({
        reason: 'Revoking sessions during access review',
      }).success,
    ).toBe(true);
    expect(AdminStaffSessionsRevokeRequestSchema.safeParse({ reason: 'short' }).success).toBe(
      false,
    );
  });

  it('validates the staff session-revocation response audit envelope', () => {
    expect(
      AdminStaffSessionsRevokeResponseSchema.safeParse({
        revokedSessionCount: 2,
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'revoke_staff_sessions',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-30T10:20:31.000Z',
        },
      }).success,
    ).toBe(true);
    expect(
      AdminStaffSessionsRevokeResponseSchema.safeParse({
        revokedSessionCount: -1,
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'revoke_staff_sessions',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-30T10:20:31.000Z',
        },
      }).success,
    ).toBe(false);
  });

  it('enforces the bounded staff-invitation governance request', () => {
    const parsed = AdminStaffInviteRequestSchema.safeParse({
      email: ' Invited.Staff@Spareparts-Platform.TEST ',
      roleCodes: ['platform_auditor'],
      reason: 'Quarterly access review requires a second auditor',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.email).toBe('invited.staff@spareparts-platform.test');
    }
    expect(
      AdminStaffInviteRequestSchema.safeParse({
        email: 'not-an-email',
        roleCodes: ['platform_auditor'],
        reason: 'Quarterly access review requires a second auditor',
      }).success,
    ).toBe(false);
    expect(
      AdminStaffInviteRequestSchema.safeParse({
        email: 'invited.staff@spareparts-platform.test',
        roleCodes: [],
        reason: 'Quarterly access review requires a second auditor',
      }).success,
    ).toBe(false);
    expect(
      AdminStaffInviteRequestSchema.safeParse({
        email: 'invited.staff@spareparts-platform.test',
        roleCodes: ['platform_auditor'],
        reason: 'short',
      }).success,
    ).toBe(false);
  });

  it('validates the staff-invitation response audit envelope', () => {
    expect(
      AdminStaffInviteResponseSchema.safeParse({
        staff: {
          id: '01M8P192GT8Q9VYCGXPSRP0GDP',
          email: 'invited.staff@spareparts-platform.test',
          displayName: null,
          roles: [{ code: 'platform_auditor', name: 'Platform Auditor' }],
          status: 'active',
          createdAt: '2026-11-30T10:20:31.000Z',
          lastLoginAt: null,
        },
        inviteToken: 'inv-token-32chars-000000000000000000000000',
        inviteExpiresAt: '2026-12-07T10:20:31.000Z',
        inviteEmailQueued: false,
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'invite_staff_account',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-30T10:20:31.000Z',
        },
      }).success,
    ).toBe(true);
    expect(
      AdminStaffInviteResponseSchema.safeParse({
        staff: {
          id: '01M8P192GT8Q9VYCGXPSRP0GDP',
          email: 'invited.staff@spareparts-platform.test',
          displayName: null,
          roles: [],
          status: 'active',
          createdAt: '2026-11-30T10:20:31.000Z',
          lastLoginAt: null,
        },
        inviteToken: 'short',
        inviteExpiresAt: '2026-12-07T10:20:31.000Z',
        inviteEmailQueued: false,
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'invite_staff_account',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-30T10:20:31.000Z',
        },
      }).success,
    ).toBe(false);
  });

  it('normalizes bounded staff access-events query parameters', () => {
    const parsed = AdminStaffAccessEventsQuerySchema.safeParse({
      event_type: 'login_failure',
      outcome: 'failure',
      page: '2',
      page_size: '20',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        event_type: 'login_failure',
        outcome: 'failure',
        page: 2,
        page_size: 20,
      });
    }
    expect(AdminStaffAccessEventsQuerySchema.safeParse({}).success).toBe(true);
    expect(AdminStaffAccessEventsQuerySchema.safeParse({ page_size: '7' }).success).toBe(false);
    expect(AdminStaffAccessEventsQuerySchema.safeParse({ outcome: 'unknown' }).success).toBe(false);
    expect(AdminStaffAccessEventsQuerySchema.safeParse({ event_type: 'bad type!' }).success).toBe(
      false,
    );
  });

  it('validates the staff access-events response envelope', () => {
    expect(
      AdminStaffAccessEventsResponseSchema.safeParse({
        events: [
          {
            id: 'clsk3j2x90000a1b2c3d4e5f6',
            eventType: 'login_success',
            success: true,
            occurredAt: '2026-11-29T10:20:30.000Z',
            failureReason: null,
            sessionId: '01M8P199F9M04ZEC0H4B3N9933',
            ipAddress: '203.0.113.10',
            userAgent: 'Browser/1.0',
          },
        ],
        pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
        filters: { eventTypes: ['login_success'] },
      }).success,
    ).toBe(true);
    expect(
      AdminStaffAccessEventsResponseSchema.safeParse({
        events: [
          {
            id: 'clsk3j2x90000a1b2c3d4e5f6',
            eventType: 'login_success',
            success: true,
            occurredAt: 'not-a-date',
            failureReason: null,
            sessionId: null,
            ipAddress: null,
            userAgent: null,
          },
        ],
        pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
        filters: { eventTypes: [] },
      }).success,
    ).toBe(false);
  });
});
