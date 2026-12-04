import { afterEach, describe, expect, it, vi } from 'vitest';

import { validateCustomerAccessToken } from './customer-context';

const response = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('customer session validation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('accepts only validated customer-scoped sessions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        response(200, {
          valid: true,
          user: {
            identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
            accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
            scope: 'customer',
          },
        }),
      ),
    );
    await expect(validateCustomerAccessToken('token')).resolves.toBe(true);
  });

  it('rejects valid tokens from another actor scope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        response(200, {
          valid: true,
          user: {
            identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
            accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
            scope: 'tenant',
          },
        }),
      ),
    );
    await expect(validateCustomerAccessToken('token')).resolves.toBe(false);
  });

  it('fails closed to guest state on invalid or unreachable sessions', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(401, { ok: false })));
    await expect(validateCustomerAccessToken('expired')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    await expect(validateCustomerAccessToken('offline')).resolves.toBe(false);
  });
});
