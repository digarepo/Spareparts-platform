import { describe, expect, it } from 'vitest';

import { PlatformAuthValidationResponseSchema } from './auth-validation.schema';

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

  it('rejects malformed identity shapes', () => {
    expect(PlatformAuthValidationResponseSchema.safeParse({ valid: true }).success).toBe(true);
    expect(
      PlatformAuthValidationResponseSchema.safeParse({
        valid: true,
        user: { identityId: '', accountId: 'account-1', scope: 'platform' },
      }).success,
    ).toBe(false);
  });
});
