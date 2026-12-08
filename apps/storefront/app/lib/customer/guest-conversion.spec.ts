// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api';
import {
  beginGuestOrderClaim,
  claimGuestOrders,
  claimGuestOrdersBounded,
  classifyGuestOrderClaimError,
  guestOrderClaimPhase,
  mergeGuestCart,
  resetGuestConversionMemoryState,
  settleGuestOrderClaimFailed,
  settleGuestOrderClaimSucceeded,
} from './guest-conversion';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mergeSuccessBody() {
  return {
    status: 'merged',
    claimReference: 'gca_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    mergedCartCount: 1,
    mergedLineCount: 2,
    combinedLineCount: 1,
    requiresValidation: false,
    carts: [
      {
        sourceCartId: 'cart_source',
        targetCartId: 'cart_target',
        tenantId: 'tenant-1',
        mode: 'merged',
        lineCount: 2,
        combinedLineCount: 1,
        requiresValidation: false,
      },
    ],
  };
}

function claimBody(overrides: Record<string, unknown> = {}) {
  return {
    status: 'claimed',
    claimReference: 'gca_01ARZ3NDEKTSV4RRFFQ69G5FAW',
    claimedOrderIds: ['order-1'],
    alreadyClaimedOrderIds: [],
    claimedOrderCount: 1,
    remainingEligibleCount: 0,
    boundedClaimLimit: 100,
    ...overrides,
  };
}

function clearCookieJar() {
  document.cookie.split(';').forEach((entry) => {
    const name = entry.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
}

describe('guest conversion client', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearCookieJar();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts an empty strict body with the possession token header and customer actor metadata', async () => {
    const mock = vi.fn().mockResolvedValue(jsonResponse(200, mergeSuccessBody()));
    vi.stubGlobal('fetch', mock);

    await mergeGuestCart('guest-token-1');

    const [url, init] = mock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toContain('/customer/guest-conversion/cart-merge');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{}');
    expect(headers['x-cart-session']).toBe('guest-token-1');
    expect(headers['x-actor-kind']).toBe('customer');
    expect(init.credentials).toBe('include');
    expect(headers.Authorization).toBeUndefined();
  });

  it('echoes the double-submit CSRF token on conversion mutations when one is known', async () => {
    const csrf = `cookie-${'c'.repeat(40)}`;
    document.cookie = `spareparts_customer_csrf=${csrf}; path=/`;
    const mock = vi.fn().mockResolvedValue(jsonResponse(200, claimBody()));
    vi.stubGlobal('fetch', mock);

    await claimGuestOrders('guest-token-1');

    const headers = mock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers['x-csrf-token']).toBe(csrf);
    expect((mock.mock.calls[0]?.[0] as string).includes('order-claim')).toBe(true);
  });

  it('parses contract responses and rejects malformed payloads explicitly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, { unexpected: true })));
    const error = await mergeGuestCart('guest-token-1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe('ContractValidationError');
  });

  it('classifies verification, mismatch, token, conflict, and generic failures truthfully', () => {
    expect(
      classifyGuestOrderClaimError(
        new ApiError({
          status: 403,
          code: 'FORBIDDEN',
          message: 'Verify your email before claiming guest orders',
          details: { reason: 'email_unverified' },
        }),
      ),
    ).toBe('unverified-email');
    expect(
      classifyGuestOrderClaimError(
        new ApiError({
          status: 403,
          code: 'FORBIDDEN',
          message: 'Guest order contact email does not match the verified account email',
          details: { reason: 'contact_email_mismatch' },
        }),
      ),
    ).toBe('email-mismatch');
    expect(
      classifyGuestOrderClaimError(
        new ApiError({
          status: 403,
          code: 'FORBIDDEN',
          message: 'Guest conversion is not available for this customer',
        }),
      ),
    ).toBe('forbidden');
    expect(
      classifyGuestOrderClaimError(
        new ApiError({
          status: 401,
          code: 'UNAUTHORIZED',
          message: 'Invalid or expired cart session',
        }),
      ),
    ).toBe('invalid-token');
    expect(
      classifyGuestOrderClaimError(
        new ApiError({
          status: 409,
          code: 'CONFLICT',
          message: 'Guest conversion conflicts',
          details: { reason: 'conversion_conflict' },
        }),
      ),
    ).toBe('conflict');
    expect(
      classifyGuestOrderClaimError(
        new ApiError({ status: 500, code: 'INTERNAL', message: 'boom' }),
      ),
    ).toBe('unavailable');
  });

  it('does not depend on human-readable message text when machine-readable reasons are present', () => {
    expect(
      classifyGuestOrderClaimError(
        new ApiError({
          status: 403,
          code: 'FORBIDDEN',
          message: 'unexpected server copy',
          details: { reason: 'email_unverified' },
        }),
      ),
    ).toBe('unverified-email');
  });

  it('loops bounded claims until nothing remains and reports totals', async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, claimBody({ claimedOrderCount: 100, remainingEligibleCount: 50 })),
      )
      .mockResolvedValueOnce(jsonResponse(200, claimBody({ claimedOrderCount: 50 })));
    vi.stubGlobal('fetch', mock);

    const outcome = await claimGuestOrdersBounded('guest-token-1');

    expect(mock).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({
      status: 'claimed',
      claimedOrderCount: 150,
      remainingEligibleCount: 0,
      truncated: false,
    });
  });

  it('marks the run truncated instead of looping forever when the batch bound keeps cutting', async () => {
    const mock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          jsonResponse(200, claimBody({ claimedOrderCount: 100, remainingEligibleCount: 500 })),
        ),
      );
    vi.stubGlobal('fetch', mock);

    const outcome = await claimGuestOrdersBounded('guest-token-1', undefined, 3);

    expect(mock).toHaveBeenCalledTimes(3);
    expect(outcome.truncated).toBe(true);
    expect(outcome.remainingEligibleCount).toBe(500);
  });

  it('stops the loop defensively when an invocation claims nothing but remainder is reported', async () => {
    const mock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          200,
          claimBody({
            status: 'noop',
            claimedOrderIds: [],
            claimedOrderCount: 0,
            remainingEligibleCount: 5,
          }),
        ),
      ),
    );
    vi.stubGlobal('fetch', mock);

    const outcome = await claimGuestOrdersBounded('guest-token-1');

    expect(mock).toHaveBeenCalledTimes(1);
    expect(outcome.truncated).toBe(true);
  });

  it('tracks claim phases once per attempt and exposes outcomes', () => {
    resetGuestConversionMemoryState();
    expect(guestOrderClaimPhase('acc-1', 'token-1')).toBe('required');
    expect(beginGuestOrderClaim('acc-1', 'token-1')).toBe(true);
    expect(guestOrderClaimPhase('acc-1', 'token-1')).toBe('in-flight');
    expect(beginGuestOrderClaim('acc-1', 'token-1')).toBe(false);

    settleGuestOrderClaimFailed('acc-1', 'token-1', 'unavailable');
    expect(guestOrderClaimPhase('acc-1', 'token-1')).toBe('failed');

    settleGuestOrderClaimSucceeded('acc-1', 'token-1', {
      status: 'noop',
      claimedOrderCount: 0,
      alreadyClaimedOrderCount: 0,
      remainingEligibleCount: 0,
      truncated: false,
      claimReference: 'gca_x',
    });
    expect(guestOrderClaimPhase('acc-1', 'token-1')).toBe('succeeded');

    resetGuestConversionMemoryState();
    expect(guestOrderClaimPhase('acc-1', 'token-1')).toBe('required');
  });
});
