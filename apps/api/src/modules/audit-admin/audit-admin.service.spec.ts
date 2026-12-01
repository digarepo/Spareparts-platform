import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { generateULID } from '@spareparts/contracts';
import type { AuthService } from '../../auth/auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { AuditAdminService } from './audit-admin.service';

const platform = { accountId: 'staff-account', scope: 'platform' } as AuthContext;
const tenant = { accountId: 'tenant-account', scope: 'tenant' } as AuthContext;
const requestContext = { correlationId: generateULID() } as never;

function fixture(permissions: string[] = []) {
  const getAuthorizationContext = vi.fn().mockResolvedValue({ permissions });
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(0),
    authEvent: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    staffGovernanceEvent: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    tenantGovernanceEvent: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    searchAuditLog: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    policyDeploymentSnapshot: { findFirst: vi.fn() },
    platformAuditEvent: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      create: vi.fn().mockResolvedValue({}),
    },
    adminAuditSavedView: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  (db as Record<string, unknown>).$transaction = vi.fn(
    async (callback: (tx: unknown) => Promise<unknown>) => callback(db),
  );
  // listEvents/export run inside an RLS-scoped transaction, which fails closed
  // without an auth context; emulate the request-scoped context for unit runs.
  AuthContextManager.setContext({
    accountId: 'staff-account',
    identityId: 'identity-1',
    scope: 'platform',
  } as never);
  return {
    service: new AuditAdminService(
      { getAuthorizationContext } as unknown as AuthService,
      { db } as unknown as PrismaService,
    ),
    db,
  };
}

function feedRow(overrides: Record<string, unknown> = {}) {
  return {
    source: 'staff',
    ref_id: generateULID(),
    occurred_at: new Date('2026-11-30T10:00:00.000Z'),
    actor: 'staff-actor',
    action: 'suspend',
    outcome: 'succeeded',
    reason: 'Policy violation',
    correlation_id: generateULID(),
    entity_type: 'staff',
    entity_id: generateULID(),
    ...overrides,
  };
}

describe('AuditAdminService', () => {
  it('returns normalized feed rows for view:audit actors', async () => {
    const { service, db } = fixture(['view:audit']);
    db.$queryRaw.mockResolvedValue([feedRow({ source: 'auth', outcome: 'failed' })]);
    const result = await service.listEvents({}, platform);
    expect(result.events[0]).toMatchObject({
      source: 'auth',
      actor: 'staff-actor',
      outcome: 'failed',
    });
    expect(result.events[0]!.ref).toMatch(/^auth:/);
    expect(result.hasMore).toBe(false);
  });

  it('rejects the feed for non-platform scope and missing permission', async () => {
    const { service, db } = fixture(['view:audit']);
    await expect(service.listEvents({}, tenant)).rejects.toBeInstanceOf(ForbiddenException);
    const second = fixture([]);
    await expect(second.service.listEvents({}, platform)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(second.db.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects invalid filters and malformed cursors', async () => {
    const { service } = fixture(['view:audit']);
    await expect(service.listEvents({ from: 'not-a-date' }, platform)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.listEvents({ cursor: 'nonsense' }, platform)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('marks pagination state when a page overflows', async () => {
    const { service, db } = fixture(['view:audit']);
    db.$queryRaw.mockResolvedValue(Array.from({ length: 51 }, () => feedRow()));
    const result = await service.listEvents({}, platform);
    expect(result.events).toHaveLength(50);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toContain('|');
  });

  it('resolves bare ids to policy details and prefixed refs to their source', async () => {
    const { service, db } = fixture(['view:audit']);
    const id = generateULID();
    db.policyDeploymentSnapshot.findFirst.mockResolvedValue({
      id,
      policyId: 'cart-lifetime',
      deploymentRef: 'release-1',
      actor: 'ci:production',
      reason: 'Approved release',
      correlationId: generateULID(),
      recordedAt: new Date('2026-11-30T10:00:00.000Z'),
      snapshot: { name: 'Cart lifetime' },
    });
    const bare = await service.getEvent(id, platform);
    expect(bare.event.source).toBe('policy');
    expect(bare.event.action).toBe('policy_deployment');
    expect(bare.fields.map((field) => field.value)).toContain('release-1');
    db.staffGovernanceEvent.findFirst.mockResolvedValue(null);
    await expect(service.getEvent(`staff:${generateULID()}`, platform)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.getEvent('platform:not a valid id!!', platform)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('enforces act:audit for saved views and export', async () => {
    const { service } = fixture(['view:audit']);
    await expect(
      service.createView({ name: 'Mine', filters: {} }, platform),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.deleteView(generateULID(), platform)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.exportEvents(
        {
          filters: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' },
          reason: 'Review',
          confirmed: true,
        },
        platform,
        requestContext,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('scopes saved views to the owning account and bounds filters', async () => {
    const { service, db } = fixture(['view:audit', 'act:audit']);
    db.adminAuditSavedView.create.mockResolvedValue({
      id: generateULID(),
      name: 'Suspensions',
      filters: { source: 'staff', action: 'suspend' },
      createdAt: new Date('2026-11-30T10:00:00.000Z'),
      updatedAt: new Date('2026-11-30T10:00:00.000Z'),
    });
    const created = await service.createView(
      { name: 'Suspensions', filters: { source: 'staff', action: 'suspend' } },
      platform,
    );
    expect(created.view.name).toBe('Suspensions');
    expect(db.adminAuditSavedView.create.mock.calls[0]?.[0].data.accountId).toBe('staff-account');
    await expect(
      service.createView({ name: '', filters: {} }, platform),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createView({ name: 'x', filters: { source: 'nonsense' } }, platform),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('records a platform audit event for each export and returns bounded CSV', async () => {
    const { service, db } = fixture(['view:audit', 'act:audit']);
    db.$queryRaw.mockResolvedValue([feedRow()]);
    const result = await service.exportEvents(
      {
        filters: {
          from: '2026-11-01T00:00:00.000Z',
          to: '2026-11-30T23:59:59.000Z',
          source: 'staff',
        },
        reason: 'Quarterly review',
        confirmed: true,
      },
      platform,
      requestContext,
    );
    expect(result.rowCount).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.csv.split('\n')).toHaveLength(2);
    expect(result.csv).toContain('staff:');
    const record = db.platformAuditEvent.create.mock.calls[0]?.[0].data;
    expect(record.action).toBe('audit_export');
    expect(record.actorAccountId).toBe('staff-account');
    expect(record.detail.rowCount).toBe(1);
    expect(record.reason).toBe('Quarterly review');
  });

  it('requires a bounded range for exports', async () => {
    const { service, db } = fixture(['view:audit', 'act:audit']);
    await expect(
      service.exportEvents({ filters: {}, reason: 'x', confirmed: true }, platform, requestContext),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});
