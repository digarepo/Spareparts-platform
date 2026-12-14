// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authState: {
    status: 'unauthenticated' as 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable',
    isAuthenticated: false,
    session: null as {
      identityId: string;
      accountId: string;
      accessTokenExpiresAtMs: number | null;
      emailVerified?: boolean;
    } | null,
  },
  absorbServerCartLines: vi.fn(),
  mergeGuestCart: vi.fn(),
  claimGuestOrdersBounded: vi.fn(),
  fetchServerCart: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock('../auth/customer-context', () => ({
  useCustomer: () => mocks.authState,
}));

vi.mock('../cart/cart-context', () => ({
  useCart: () => ({
    hydrated: true,
    absorbServerCartLines: mocks.absorbServerCartLines,
  }),
}));

vi.mock('../cart/server-cart', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../cart/server-cart')>();
  return { ...actual, fetchServerCart: mocks.fetchServerCart };
});

vi.mock('./guest-conversion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./guest-conversion')>();
  return {
    ...actual,
    mergeGuestCart: mocks.mergeGuestCart,
    claimGuestOrdersBounded: mocks.claimGuestOrdersBounded,
  };
});

vi.mock('@spareparts/ui/components/ui/sonner', () => ({
  toast: { success: mocks.toastSuccess, warning: mocks.toastWarning },
}));

import {
  guestCartMergePhase,
  isGuestCartMergeBlocking,
  resetGuestCartMergeState,
} from '../cart/guest-merge-state';
import { guestOrderClaimPhase, resetGuestConversionMemoryState } from './guest-conversion';
import { GuestConversionEffects } from './guest-conversion-effects';

const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const token = 'guest-token-1';

function plantGuestToken() {
  window.localStorage.setItem('sf.cartSession', token);
  window.localStorage.setItem(
    'sf.cartSession.expiresAt',
    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  );
}

function signIn(emailVerified = false) {
  mocks.authState.status = 'authenticated';
  mocks.authState.isAuthenticated = true;
  mocks.authState.session = {
    identityId: 'id-1',
    accountId,
    accessTokenExpiresAtMs: null,
    emailVerified,
  };
}

function signOut() {
  mocks.authState.status = 'unauthenticated';
  mocks.authState.isAuthenticated = false;
  mocks.authState.session = null;
}

function mergeResult(overrides: Record<string, unknown> = {}) {
  return {
    status: 'merged',
    claimReference: 'gca_ref',
    mergedCartCount: 1,
    mergedLineCount: 1,
    combinedLineCount: 0,
    requiresValidation: false,
    carts: [],
    ...overrides,
  };
}

function serverCartWithItem() {
  return {
    customerId: accountId,
    itemCount: 2,
    grandTotal: '200.00',
    carts: [
      {
        id: 'cart-1',
        tenantId: 'tenant-1',
        tenantName: 'Seller',
        status: 'active',
        expiresAt: null,
        subtotal: '200.00',
        items: [
          {
            id: 'item-1',
            variantId: 'variant-1',
            quantity: 2,
            unitPrice: '100.00',
            lineTotal: '200.00',
            productName: 'Brake pads',
            variantName: 'Front',
          },
        ],
      },
    ],
  };
}

describe('guest conversion effects', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  function render() {
    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <GuestConversionEffects />
        </QueryClientProvider>,
      );
    });
  }

  async function flush(times = 6) {
    for (let index = 0; index < times; index += 1) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGuestCartMergeState();
    resetGuestConversionMemoryState();
    vi.clearAllMocks();
    signOut();
    mocks.mergeGuestCart.mockResolvedValue(mergeResult());
    mocks.fetchServerCart.mockResolvedValue(serverCartWithItem());
    mocks.claimGuestOrdersBounded.mockResolvedValue({
      status: 'noop',
      claimedOrderCount: 0,
      alreadyClaimedOrderCount: 0,
      remainingEligibleCount: 0,
      truncated: false,
      claimReference: 'gca_claim',
    });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('does not attempt any conversion while signed out', async () => {
    plantGuestToken();
    render();
    await flush();
    expect(mocks.mergeGuestCart).not.toHaveBeenCalled();
    expect(mocks.claimGuestOrdersBounded).not.toHaveBeenCalled();
  });

  it('does not attempt a merge when no guest possession token exists', async () => {
    signIn();
    render();
    await flush();
    expect(mocks.mergeGuestCart).not.toHaveBeenCalled();
  });

  it('attempts exactly one merge per sign-in transition and absorbs the merged server cart', async () => {
    plantGuestToken();
    signIn();
    render();
    await flush();

    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(1);
    expect(mocks.mergeGuestCart).toHaveBeenCalledWith(token);
    expect(mocks.fetchServerCart).toHaveBeenCalled();
    expect(mocks.absorbServerCartLines).toHaveBeenCalledTimes(1);
    expect(mocks.absorbServerCartLines).toHaveBeenCalledWith([
      {
        tenantId: 'tenant-1',
        tenantName: 'Seller',
        catalogVariantId: 'variant-1',
        productName: 'Brake pads',
        variantName: 'Front',
        quantity: 2,
        unitPrice: 100,
      },
    ]);
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);

    // Re-rendering within the same transition never re-fires the attempt.
    render();
    await flush();
    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(1);
    expect(guestCartMergePhase(accountId, token)).toBe('succeeded');
    expect(isGuestCartMergeBlocking(accountId)).toBe(false);
  });

  it('warns honestly instead of celebrating when the merge requires validation', async () => {
    plantGuestToken();
    signIn();
    mocks.mergeGuestCart.mockResolvedValue(mergeResult({ requiresValidation: true }));
    render();
    await flush();

    expect(mocks.toastWarning).toHaveBeenCalledTimes(1);
    expect(mocks.toastWarning.mock.calls[0]?.[0]).toMatch(/review item prices/i);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('preserves local cart lines on merge failure and resumes ordinary behavior without retry loops', async () => {
    plantGuestToken();
    signIn();
    mocks.mergeGuestCart.mockRejectedValue(new Error('network down'));
    render();
    await flush();

    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(1);
    // Fail-safe: no absorption, no local cart mutation, and the sync gate
    // reopens so the pre-existing signed-in behavior simply continues.
    expect(mocks.absorbServerCartLines).not.toHaveBeenCalled();
    expect(mocks.fetchServerCart).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(guestCartMergePhase(accountId, token)).toBe('failed');
    expect(isGuestCartMergeBlocking(accountId)).toBe(false);

    // No automatic retry within the transition.
    render();
    await flush();
    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(1);
  });

  it('never fires a second attempt after sign-out alone, and re-arms once for a new sign-in', async () => {
    plantGuestToken();
    signIn();
    render();
    await flush();
    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(1);

    act(() => signOut());
    render();
    await flush();
    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(1);
    expect(mocks.absorbServerCartLines).toHaveBeenCalledTimes(1);

    // A fresh sign-in is a new transition: the same token may hold new guest
    // cart content, so exactly one new attempt is correct.
    act(() => signIn());
    render();
    await flush();
    expect(mocks.mergeGuestCart).toHaveBeenCalledTimes(2);
  });

  it('does not auto-claim while the account email is unverified', async () => {
    plantGuestToken();
    signIn(false);
    render();
    await flush();
    expect(mocks.claimGuestOrdersBounded).not.toHaveBeenCalled();
  });

  it('auto-claims once when the session email is verified and invalidates order queries', async () => {
    plantGuestToken();
    signIn(true);
    mocks.claimGuestOrdersBounded.mockResolvedValue({
      status: 'claimed',
      claimedOrderCount: 2,
      alreadyClaimedOrderCount: 0,
      remainingEligibleCount: 0,
      truncated: false,
      claimReference: 'gca_claim',
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    render();
    await flush();

    expect(mocks.claimGuestOrdersBounded).toHaveBeenCalledTimes(1);
    expect(mocks.claimGuestOrdersBounded).toHaveBeenCalledWith(token);
    expect(invalidateSpy).toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith('2 guest orders were added to your account.');
    expect(guestOrderClaimPhase(accountId, token)).toBe('succeeded');

    render();
    await flush();
    expect(mocks.claimGuestOrdersBounded).toHaveBeenCalledTimes(1);
  });

  it('auto-claims when verification completes mid-session', async () => {
    plantGuestToken();
    signIn(false);
    render();
    await flush();
    expect(mocks.claimGuestOrdersBounded).not.toHaveBeenCalled();

    act(() => {
      if (mocks.authState.session) mocks.authState.session.emailVerified = true;
    });
    render();
    await flush();
    expect(mocks.claimGuestOrdersBounded).toHaveBeenCalledTimes(1);
  });

  it('records claim failure without retrying automatically', async () => {
    plantGuestToken();
    signIn(true);
    mocks.claimGuestOrdersBounded.mockRejectedValue(new Error('boom'));
    render();
    await flush();

    expect(mocks.claimGuestOrdersBounded).toHaveBeenCalledTimes(1);
    expect(guestOrderClaimPhase(accountId, token)).toBe('failed');

    render();
    await flush();
    expect(mocks.claimGuestOrdersBounded).toHaveBeenCalledTimes(1);
  });
});
