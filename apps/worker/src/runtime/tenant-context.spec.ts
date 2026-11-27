import { describe, expect, it } from 'vitest';
import { validateTenantJobContext } from './tenant-context';

describe('tenant job context', () => {
  it('validates and freezes explicit tenant context', () => {
    const context = validateTenantJobContext({
      tenantId: 'tenant-123456',
      actorId: 'actor-123456',
      scope: 'tenant',
      correlationId: 'corr-1',
    });
    expect(context.scope).toBe('tenant');
    expect(Object.isFrozen(context)).toBe(true);
  });

  it('fails closed before mutation when tenant context is missing or invalid', () => {
    expect(() => validateTenantJobContext(undefined)).toThrow('required');
    expect(() =>
      validateTenantJobContext({ tenantId: '', actorId: 'actor-123456', scope: 'tenant' }),
    ).toThrow('tenantId');
    expect(() =>
      validateTenantJobContext({
        tenantId: 'tenant-123456',
        actorId: 'actor-123456',
        scope: 'customer',
      }),
    ).toThrow('scope');
  });
});
