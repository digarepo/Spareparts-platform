import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import {
  SEARCH_VISIBILITY_CONTEXT,
  SearchVisibilityContextGuard,
} from '../../../http/guards/search.guard';

function executionContext(request: Record<PropertyKey, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as ExecutionContext;
}

describe('SearchVisibilityContextGuard', () => {
  it('derives explicit anonymous customer context for public discovery', () => {
    const request: Record<PropertyKey, unknown> = {};
    const allowed = new SearchVisibilityContextGuard().canActivate(executionContext(request));
    expect(allowed).toBe(true);
    expect(request[SEARCH_VISIBILITY_CONTEXT]).toEqual({
      scope: 'customer',
      actorId: 'anonymous',
    });
  });

  it('uses verified tenant identity and never query parameters as context', () => {
    const request: Record<PropertyKey, unknown> = {
      auth: {
        scope: 'tenant',
        accountId: 'account-one',
        identityId: 'identity-one',
        tenantId: 'tenant-a',
      },
      query: { tenantId: 'attacker-controlled' },
    };
    expect(new SearchVisibilityContextGuard().canActivate(executionContext(request))).toBe(true);
    expect(request[SEARCH_VISIBILITY_CONTEXT]).toMatchObject({
      scope: 'tenant',
      tenantId: 'tenant-a',
    });
  });

  it('fails closed when tenant context is ambiguous', () => {
    const request: Record<PropertyKey, unknown> = {
      auth: { scope: 'tenant', accountId: 'account-one', identityId: 'identity-one' },
    };
    expect(() => new SearchVisibilityContextGuard().canActivate(executionContext(request))).toThrow(
      ForbiddenException,
    );
  });
});
