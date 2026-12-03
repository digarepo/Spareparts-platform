import { describe, expect, it } from 'vitest';

import { PlatformAuthValidationResponseSchema } from './auth-validation.contract';

describe('PlatformAuthValidationResponseSchema', () => {
  it('accepts the current backend validation shape', () => {
    const parsed = PlatformAuthValidationResponseSchema.safeParse({
      valid: true,
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'platform',
      },
    });

    expect(parsed.success).toBe(true);
  });

  it('accepts backend-provided roles and permissions when available', () => {
    const parsed = PlatformAuthValidationResponseSchema.safeParse({
      valid: true,
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'platform',
        roles: ['platform-observer'],
        permissions: ['view:tenants'],
      },
    });

    expect(parsed.success).toBe(true);
  });

  it('rejects unknown authentication scopes', () => {
    expect(
      PlatformAuthValidationResponseSchema.safeParse({
        valid: true,
        user: { identityId: 'identity-1', accountId: 'account-1', scope: 'unknown' },
      }).success,
    ).toBe(false);
  });

  it('requires tenant context for tenant-scoped validation responses', () => {
    expect(
      PlatformAuthValidationResponseSchema.safeParse({
        valid: true,
        user: { identityId: 'identity-1', accountId: 'account-1', scope: 'tenant' },
      }).success,
    ).toBe(false);
  });

  it('rejects malformed identity shapes', () => {
    expect(PlatformAuthValidationResponseSchema.safeParse({ valid: true }).success).toBe(false);
    expect(PlatformAuthValidationResponseSchema.safeParse({ valid: false }).success).toBe(true);
    expect(
      PlatformAuthValidationResponseSchema.safeParse({
        valid: true,
        user: { identityId: '', accountId: 'account-1', scope: 'platform' },
      }).success,
    ).toBe(false);
  });
});
