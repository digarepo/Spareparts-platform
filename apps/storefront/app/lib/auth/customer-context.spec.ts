// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { inspectCustomerSession } from './customer-auth';
import { clearCustomerSessionState } from './session-storage';

const response = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('customer session validation', () => {
  beforeEach(() => clearCustomerSessionState());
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
    const result = await inspectCustomerSession();
    expect(result.status).toBe('valid');
  });

  it('surfaces the customer sign-in email for checkout prefill after a reload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        response(200, {
          valid: true,
          user: {
            identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
            accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
            scope: 'customer',
            email: 'buyer@example.com',
          },
        }),
      ),
    );
    const result = await inspectCustomerSession();
    expect(result).toMatchObject({ status: 'valid', email: 'buyer@example.com' });
  });

  it('rejects sessions from another actor scope', async () => {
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
    const result = await inspectCustomerSession();
    expect(result.status).toBe('invalid');
  });

  it('distinguishes rejection from unavailability', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(401, { ok: false })));
    expect((await inspectCustomerSession()).status).toBe('invalid');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    expect((await inspectCustomerSession()).status).toBe('unavailable');
  });

  it('never attaches a bearer token and always sends cookies', async () => {
    const mock = vi.fn().mockResolvedValue(response(401, { ok: false }));
    vi.stubGlobal('fetch', mock);

    await inspectCustomerSession();

    const init = mock.mock.calls[0]?.[1] as RequestInit;
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});
