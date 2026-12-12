import { describe, expect, it } from 'vitest';

import {
  AdminTenantDetailParamsSchema,
  AdminTenantDetailResponseSchema,
  AdminTenantGovernanceFlagUpdateRequestSchema,
  AdminTenantGovernanceFlagUpdateResponseSchema,
  AdminTenantListQuerySchema,
  AdminTenantListResponseSchema,
  AdminTenantMetricsResponseSchema,
  AdminTenantStatusUpdateRequestSchema,
  AdminTenantStatusUpdateResponseSchema,
} from './tenants';

describe('admin tenant contracts', () => {
  it('applies bounded list pagination defaults', () => {
    expect(AdminTenantListQuerySchema.parse({})).toEqual({ page: 1, page_size: 10 });
  });

  it('accepts supported filters and coerces bounded pagination values', () => {
    expect(
      AdminTenantListQuerySchema.parse({
        q: 'brake',
        status: 'active',
        created_from: '2026-11-01',
        created_to: '2026-11-28',
        page: '2',
        page_size: '20',
      }),
    ).toEqual({
      q: 'brake',
      status: 'active',
      created_from: '2026-11-01',
      created_to: '2026-11-28',
      page: 2,
      page_size: 20,
    });
  });

  it('rejects unsafe lifecycle states, unbounded page sizes, and reversed dates', () => {
    expect(AdminTenantListQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(AdminTenantListQuerySchema.safeParse({ page_size: '500' }).success).toBe(false);
    expect(AdminTenantListQuerySchema.safeParse({ created_from: '2026-02-31' }).success).toBe(
      false,
    );
    expect(
      AdminTenantListQuerySchema.safeParse({
        created_from: '2026-11-20',
        created_to: '2026-11-10',
      }).success,
    ).toBe(false);
  });

  it('validates the minimal platform-safe tenant-list response shape', () => {
    expect(
      AdminTenantListResponseSchema.safeParse({
        tenants: [
          {
            id: 'tenant_1',
            name: 'Acme Parts',
            status: 'active',
            createdAt: '2026-11-20T10:20:30.000Z',
          },
        ],
        pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
      }).success,
    ).toBe(true);
  });

  it('validates aggregate tenant metrics without tenant identifiers', () => {
    expect(
      AdminTenantMetricsResponseSchema.safeParse({
        generatedAt: '2026-12-08T10:00:00.000Z',
        bucketTimezone: 'UTC',
        total: 4,
        byStatus: [
          { status: 'active', count: 2 },
          { status: 'pending', count: 1 },
          { status: 'suspended', count: 1 },
        ],
        createdLast30d: [
          { date: '2026-12-07', count: 0 },
          { date: '2026-12-08', count: 2 },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects unknown tenant statuses and negative aggregate counts', () => {
    const base = {
      generatedAt: '2026-12-08T10:00:00.000Z',
      bucketTimezone: 'UTC',
      total: 1,
      createdLast30d: [],
    };

    expect(
      AdminTenantMetricsResponseSchema.safeParse({
        ...base,
        byStatus: [{ status: 'deleted', count: 1 }],
      }).success,
    ).toBe(false);
    expect(
      AdminTenantMetricsResponseSchema.safeParse({
        ...base,
        byStatus: [{ status: 'active', count: -1 }],
      }).success,
    ).toBe(false);
  });

  it('bounds tenant detail path identifiers', () => {
    expect(AdminTenantDetailParamsSchema.safeParse({ tenantId: 'tenant_1' }).success).toBe(true);
    expect(AdminTenantDetailParamsSchema.safeParse({ tenantId: '' }).success).toBe(false);
    expect(AdminTenantDetailParamsSchema.safeParse({ tenantId: 'x'.repeat(161) }).success).toBe(
      false,
    );
  });

  it('requires a governance reason and validates the mutation outcome reference', () => {
    expect(
      AdminTenantStatusUpdateRequestSchema.safeParse({
        status: 'suspended',
        reason: 'Policy violation confirmed',
      }).success,
    ).toBe(true);
    expect(
      AdminTenantStatusUpdateRequestSchema.safeParse({ status: 'suspended', reason: 'no' }).success,
    ).toBe(false);
    expect(
      AdminTenantStatusUpdateRequestSchema.safeParse({ status: 'deleted', reason: 'Valid reason' })
        .success,
    ).toBe(false);
    expect(
      AdminTenantStatusUpdateResponseSchema.safeParse({
        tenant: {
          id: 'tenant_1',
          name: 'Acme Parts',
          status: 'suspended',
          createdAt: '2026-11-20T10:20:30.000Z',
          updatedAt: '2026-11-21T10:20:30.000Z',
        },
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'suspend_tenant',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-21T10:20:30.000Z',
        },
      }).success,
    ).toBe(true);
  });

  it('bounds tenant governance flag actions and validates the audit outcome', () => {
    expect(
      AdminTenantGovernanceFlagUpdateRequestSchema.safeParse({
        action: 'add',
        flag: 'compliance_review',
        reason: 'Periodic compliance review requested',
      }).success,
    ).toBe(true);
    expect(
      AdminTenantGovernanceFlagUpdateRequestSchema.safeParse({
        action: 'add',
        flag: 'admin_override',
        reason: 'Periodic compliance review requested',
      }).success,
    ).toBe(false);
    expect(
      AdminTenantGovernanceFlagUpdateResponseSchema.safeParse({
        governance: {
          flags: [
            {
              code: 'compliance_review',
              note: 'Periodic compliance review requested',
              createdAt: '2026-11-21T10:20:30.000Z',
            },
          ],
        },
        audit: {
          id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
          action: 'add_tenant_flag',
          flag: 'compliance_review',
          correlationId: 'corr-123456',
          occurredAt: '2026-11-21T10:20:30.000Z',
        },
      }).success,
    ).toBe(true);
  });

  it('validates redacted tenant detail and explicit unavailable aggregate counts', () => {
    const detail = {
      tenant: {
        id: 'tenant_1',
        name: 'Acme Parts',
        status: 'suspended',
        createdAt: '2026-11-20T10:20:30.000Z',
        updatedAt: '2026-11-21T10:20:30.000Z',
      },
      governance: {
        flags: [
          {
            code: 'risk_watch',
            note: 'Manual review required before escalation',
            createdAt: '2026-11-21T10:20:30.000Z',
          },
        ],
        recentEvents: [
          {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'add_tenant_flag',
            flag: 'risk_watch',
            reason: 'Manual review required before escalation',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-21T10:20:31.000Z',
          },
        ],
      },
      compliance: {
        legalName: 'Acme Parts Trading PLC',
        businessForm: 'private_limited_company',
        tinNumber: '0012345678',
        commercialRegistrationNumber: 'CR-AA-2015-04812',
        businessLicenseNumber: 'BL-AA-2026-11843',
        licenseRenewedUntil: '2026-07-07',
        verificationStatus: 'verified',
      },
      stats: {
        products: 8,
        publishedProducts: 5,
        orders: null,
        payments: null,
        memberships: 3,
        searchConfigurations: 2,
      },
    };

    expect(AdminTenantDetailResponseSchema.safeParse(detail).success).toBe(true);
    expect(
      AdminTenantDetailResponseSchema.safeParse({
        ...detail,
        stats: { ...detail.stats, orders: -1 },
      }).success,
    ).toBe(false);
  });
});
