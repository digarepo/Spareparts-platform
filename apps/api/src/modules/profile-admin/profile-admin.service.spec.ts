import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ProfileAdminService } from './profile-admin.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

function authContext(overrides: Partial<{ accountId: string; scope: string }> = {}) {
  return {
    accountId: overrides.accountId ?? '01J5K0A8N0F3Q6T9X2M4P7R8VE',
    identityId: 'identity-1',
    scope: overrides.scope ?? 'platform',
    roles: [],
    permissions: [],
  };
}

function makeAccount() {
  return {
    id: '01J5K0A8N0F3Q6T9X2M4P7R8VE',
    scopeCode: 'platform',
    identity: { email: 'admin@spareparts.et' },
    staffProfile: null,
    accountRoles: [{ role: { code: 'platform_admin', name: 'Platform administrator' } }],
  };
}

function makeService(options: { permissions?: string[]; tx?: object } = {}) {
  const authService = {
    getAuthorizationContext: vi
      .fn()
      .mockResolvedValue({ roles: [], permissions: options.permissions ?? [] }),
  };
  vi.spyOn(AuthContextManager, 'withRlsTransaction').mockImplementation(
    async (_db, callback) => await callback(options.tx as never),
  );
  const prisma = {
    db: {
      mfaEnrollment: { findFirst: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
      mfaRecoveryCode: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
    },
  };
  const auditService = { recordAuthSuccess: vi.fn(), recordAuthFailure: vi.fn() };
  const passwordService = { hashPassword: vi.fn(), verifyPassword: vi.fn() };
  return new ProfileAdminService(
    authService as never,
    auditService as never,
    passwordService as never,
    prisma as never,
  );
}

describe('ProfileAdminService', () => {
  it('rejects non-platform scopes', async () => {
    const service = makeService({ permissions: ['view:profile'] });
    await expect(service.getProfile(authContext({ scope: 'tenant' }))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('requires view:profile to read', async () => {
    const service = makeService({ permissions: ['act:profile'] });
    await expect(service.getProfile(authContext())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires act:profile to update', async () => {
    const service = makeService({ permissions: ['view:profile'] });
    await expect(
      service.updateProfile({ firstName: 'Abebe' }, authContext()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects invalid update payloads', async () => {
    const service = makeService({ permissions: ['act:profile'] });
    await expect(
      service.updateProfile({ firstName: 'x'.repeat(61) }, authContext()),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('normalizes an Ethiopian national phone to E.164 on update', async () => {
    const upsert = vi.fn().mockResolvedValue({
      firstName: 'Abebe',
      middleName: null,
      lastName: null,
      phone: '+251911223344',
      jobTitle: null,
      updatedAt: new Date('2026-11-30T08:30:00.000Z'),
    });
    const tx = {
      account: { findUnique: vi.fn().mockResolvedValue(makeAccount()) },
      staffProfile: { upsert },
      authEvent: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const service = makeService({ permissions: ['act:profile'], tx });
    const result = await service.updateProfile({ phone: '0911223344' }, authContext());
    expect(upsert.mock.calls[0]?.[0].create.phone).toBe('+251911223344');
    expect(result.profile.phone).toBe('+251911223344');
  });
});
