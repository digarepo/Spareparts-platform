import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

const auth = { accountId: 'acct-1', identityId: 'identity-1', scope: 'platform' };

function makeService(options: {
  credential?: { passwordHash: string; mustChange: boolean } | null;
  history?: { passwordHash: string }[];
  verifyResults?: Map<string, boolean>;
}) {
  const verifyPassword = vi
    .fn()
    .mockImplementation(
      async (plain: string, hash: string) =>
        options.verifyResults?.get(`${plain}:${hash}`) ?? plain === hash,
    );
  const tx = {
    passwordHistory: { create: vi.fn().mockResolvedValue({}) },
    passwordCredential: { update: vi.fn().mockResolvedValue({}) },
    session: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
  };
  const prisma = {
    db: {
      passwordCredential: {
        findUnique: vi.fn().mockResolvedValue(options.credential ?? null),
      },
      passwordHistory: {
        findMany: vi.fn().mockResolvedValue(options.history ?? []),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => await cb(tx)),
    },
  };
  const auditService = { recordAuthSuccess: vi.fn().mockResolvedValue(undefined) };
  const passwordService = {
    verifyPassword,
    hashPassword: vi
      .fn()
      .mockImplementation(async (plain: string) => ({ hash: `hashed:${plain}` })),
  };
  const service = new AuthService(prisma as never, auditService as never, passwordService as never);
  return { service, tx, prisma, passwordService, auditService };
}

describe('AuthService.changePassword', () => {
  it('rejects an incorrect current password', async () => {
    const { service } = makeService({
      credential: { passwordHash: 'old', mustChange: true },
      verifyResults: new Map([['wrong:old', false]]),
    });
    await expect(
      service.changePassword({ auth, currentPassword: 'wrong', newPassword: 'new-password-1' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects reuse of the current password', async () => {
    const { service } = makeService({
      credential: { passwordHash: 'same', mustChange: false },
    });
    await expect(
      service.changePassword({ auth, currentPassword: 'same', newPassword: 'same' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects reuse of a previous password hash', async () => {
    const { service } = makeService({
      credential: { passwordHash: 'current', mustChange: false },
      history: [{ passwordHash: 'older-1' }, { passwordHash: 'older-2' }],
    });
    await expect(
      service.changePassword({
        auth,
        currentPassword: 'current',
        newPassword: 'older-2',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates the credential, records history, revokes sessions and clears mustChange', async () => {
    const { service, tx, auditService } = makeService({
      credential: { passwordHash: 'temp-hash', mustChange: true },
      history: [],
    });
    const result = await service.changePassword({
      auth,
      currentPassword: 'temp-hash',
      newPassword: 'a-fresh-password',
    });
    expect(result).toEqual({ success: true });
    expect(tx.passwordHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passwordHash: 'temp-hash', identityId: 'identity-1' }),
      }),
    );
    expect(tx.passwordCredential.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          passwordHash: 'hashed:a-fresh-password',
          mustChange: false,
        }),
      }),
    );
    expect(tx.session.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ revokedReasonCode: 'password_change' }),
      }),
    );
    expect(auditService.recordAuthSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'password_change', scope: 'platform' }),
    );
  });
});

describe('AuthService.verifyMfa', () => {
  it('rejects an invalid or expired challenge ticket', async () => {
    const { service } = makeService({});
    await expect(
      service.verifyMfa({ mfaTicket: 'not-a-jwt', code: '123456' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('issues tokens after a valid TOTP code', async () => {
    const { SignJWT } = await import('jose');
    const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET!);
    const mfaTicket = await new SignJWT({
      sub: 'identity-1',
      account_id: 'acct-1',
      scope: 'platform',
      type: 'mfa_challenge',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('spareparts-platform')
      .setAudience('spareparts-api')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(secret);

    // RFC 6238 vector secret; code 287082 is valid for the current step only
    // when the test clock aligns, so instead seed a TOTP computed for now.
    const { base32Decode } = await import('../infrastructure/totp');
    const { createHmac } = await import('node:crypto');
    const step = Math.floor(Date.now() / 1000 / 30);
    const key = base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', key).update(buf).digest();
    const offset = digest[digest.length - 1]! & 0x0f;
    const raw =
      ((digest[offset]! & 0x7f) << 24) |
      (digest[offset + 1]! << 16) |
      (digest[offset + 2]! << 8) |
      digest[offset + 3]!;
    const code = String(raw % 1_000_000).padStart(6, '0');

    const prisma = {
      db: {
        mfaEnrollment: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'enroll-1',
            identityId: 'identity-1',
            secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
            status: 'enabled',
          }),
        },
        mfaRecoveryCode: { findMany: vi.fn().mockResolvedValue([]) },
        identity: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'identity-1',
            passwordCredentials: [{ mustChange: false }],
          }),
        },
        $executeRaw: vi.fn().mockResolvedValue(1),
        passwordCredential: { findUnique: vi.fn() },
        passwordHistory: { findMany: vi.fn().mockResolvedValue([]) },
      },
    };
    const auditService = { recordAuthSuccess: vi.fn(), recordAuthFailure: vi.fn() };
    const passwordService = { verifyPassword: vi.fn(), hashPassword: vi.fn() };
    const service = new AuthService(
      prisma as never,
      auditService as never,
      passwordService as never,
    );

    const result = await service.verifyMfa({ mfaTicket, code });
    expect(result.accessToken.length).toBeGreaterThan(32);
    expect(result.user.identityId).toBe('identity-1');
    expect(prisma.db.$executeRaw).toHaveBeenCalled();
    expect(auditService.recordAuthSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'mfa_verify' }),
    );
    expect(auditService.recordAuthSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'login_success' }),
    );
  });

  it('rejects a wrong code and records an mfa_failure', async () => {
    const { SignJWT } = await import('jose');
    const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET!);
    const mfaTicket = await new SignJWT({
      sub: 'identity-1',
      account_id: 'acct-1',
      scope: 'platform',
      type: 'mfa_challenge',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('spareparts-platform')
      .setAudience('spareparts-api')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(secret);

    const prisma = {
      db: {
        mfaEnrollment: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'enroll-1',
            identityId: 'identity-1',
            secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
            status: 'enabled',
          }),
        },
        mfaRecoveryCode: { findMany: vi.fn().mockResolvedValue([]) },
      },
    };
    const auditService = { recordAuthSuccess: vi.fn(), recordAuthFailure: vi.fn() };
    const passwordService = { verifyPassword: vi.fn().mockResolvedValue(false) };
    const service = new AuthService(
      prisma as never,
      auditService as never,
      passwordService as never,
    );

    await expect(service.verifyMfa({ mfaTicket, code: '000000' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(auditService.recordAuthFailure).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'mfa_failure' }),
    );
  });
});

describe('AuthService.acceptInvite', () => {
  function inviteService(invite: unknown) {
    const staffInvitationToken = {
      findUnique: vi.fn().mockResolvedValue(invite),
      update: vi.fn().mockResolvedValue({}),
    };
    const passwordCredential = { create: vi.fn().mockResolvedValue({}) };
    const prisma = { db: { staffInvitationToken, passwordCredential } };
    const passwordService = {
      hashPassword: vi
        .fn()
        .mockImplementation(async (plain: string) => ({ hash: `hashed:${plain}` })),
    };
    const auditService = { recordAuthSuccess: vi.fn().mockResolvedValue(undefined) };
    const service = new AuthService(
      prisma as never,
      auditService as never,
      passwordService as never,
    );
    return { service, staffInvitationToken, passwordCredential, passwordService, auditService };
  }

  const validInvite = {
    id: 'invite-1',
    identityId: 'identity-9',
    accountId: 'account-9',
    expiresAt: new Date(Date.now() + 60_000),
    usedAt: null,
  };

  it('sets the invitee credential and consumes the token', async () => {
    const { service, staffInvitationToken, passwordCredential, auditService } =
      inviteService(validInvite);

    await expect(
      service.acceptInvite({ token: 'raw-token-value', password: 'chosen-password-1' }),
    ).resolves.toEqual({ accepted: true });
    expect(staffInvitationToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/) },
      }),
    );
    expect(passwordCredential.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          identityId: 'identity-9',
          passwordHash: 'hashed:chosen-password-1',
          mustChange: false,
        }),
      }),
    );
    expect(staffInvitationToken.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'invite-1' },
        data: { usedAt: expect.any(Date) },
      }),
    );
    expect(auditService.recordAuthSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'invite_accept', scope: 'platform' }),
    );
  });

  it('rejects an already-used token', async () => {
    const { service, passwordCredential } = inviteService({
      ...validInvite,
      usedAt: new Date(),
    });
    await expect(
      service.acceptInvite({ token: 'raw-token-value', password: 'chosen-password-1' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordCredential.create).not.toHaveBeenCalled();
  });

  it('rejects an expired token', async () => {
    const { service, passwordCredential } = inviteService({
      ...validInvite,
      expiresAt: new Date(Date.now() - 60_000),
    });
    await expect(
      service.acceptInvite({ token: 'raw-token-value', password: 'chosen-password-1' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordCredential.create).not.toHaveBeenCalled();
  });

  it('rejects an unknown token', async () => {
    const { service, passwordCredential } = inviteService(null);
    await expect(
      service.acceptInvite({ token: 'raw-token-value', password: 'chosen-password-1' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordCredential.create).not.toHaveBeenCalled();
  });
});

describe('AuthService.getMustCompleteProfile', () => {
  function profileService(profile: { firstName: string | null; lastName: string | null } | null) {
    const prisma = {
      db: { staffProfile: { findUnique: vi.fn().mockResolvedValue(profile) } },
    };
    const service = new AuthService(prisma as never, {} as never, {} as never);
    return { service, prisma };
  }

  it('is required when no profile exists', async () => {
    const { service } = profileService(null);
    await expect(service.getMustCompleteProfile('acct-1')).resolves.toBe(true);
  });

  it('is required when a name part is missing or blank', async () => {
    const { service } = profileService({ firstName: '  ', lastName: 'Bekele' });
    await expect(service.getMustCompleteProfile('acct-1')).resolves.toBe(true);
  });

  it('clears once first and last name are set', async () => {
    const { service } = profileService({ firstName: 'Abebe', lastName: 'Bekele' });
    await expect(service.getMustCompleteProfile('acct-1')).resolves.toBe(false);
  });
});
