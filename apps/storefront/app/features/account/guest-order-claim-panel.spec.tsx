// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authState: {
    status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable',
    isAuthenticated: true,
    session: {
      identityId: 'id-1',
      accountId: 'acc-1',
      accessTokenExpiresAtMs: null,
      emailVerified: true as boolean | undefined,
    } as {
      identityId: string;
      accountId: string;
      accessTokenExpiresAtMs: number | null;
      emailVerified?: boolean;
    } | null,
  },
  runGuestOrderClaimAttempt: vi.fn(),
}));

vi.mock('../../lib/auth/customer-context', () => ({
  useCustomer: () => mocks.authState,
}));

vi.mock('../../lib/customer/guest-conversion-effects', () => ({
  runGuestOrderClaimAttempt: mocks.runGuestOrderClaimAttempt,
}));

import {
  beginGuestOrderClaim,
  resetGuestConversionMemoryState,
  settleGuestOrderClaimFailed,
  settleGuestOrderClaimSucceeded,
} from '../../lib/customer/guest-conversion';
import { GuestOrderClaimPanel } from './components/guest-order-claim-panel';

const accountId = 'acc-1';
const token = 'guest-token-1';

function plantGuestToken() {
  window.localStorage.setItem('sf.cartSession', token);
  window.localStorage.setItem(
    'sf.cartSession.expiresAt',
    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  );
}

describe('guest order claim panel', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  function render() {
    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <GuestOrderClaimPanel />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGuestConversionMemoryState();
    vi.clearAllMocks();
    mocks.runGuestOrderClaimAttempt.mockResolvedValue(null);
    mocks.authState.isAuthenticated = true;
    mocks.authState.session = {
      identityId: 'id-1',
      accountId,
      accessTokenExpiresAtMs: null,
      emailVerified: true,
    };
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders nothing when no guest possession token exists', () => {
    render();
    expect(container.textContent).toBe('');
  });

  it('explains the verification requirement conditionally when email is unverified', () => {
    plantGuestToken();
    if (mocks.authState.session) mocks.authState.session.emailVerified = false;
    render();

    const text = container.textContent ?? '';
    expect(text).toMatch(/after you verify your email/i);
    expect(text).toMatch(/how we confirm those orders belong to you/i);
    // Conditional framing: the client cannot know whether guest orders exist.
    expect(text).toMatch(/can be added/i);
    expect(text).not.toMatch(/have been added/i);
  });

  it('shows a truthful in-progress state while the automatic attempt runs', () => {
    plantGuestToken();
    beginGuestOrderClaim(accountId, token);
    render();
    expect(container.textContent).toMatch(/checking for orders you placed as a guest/i);
  });

  it('renders nothing for a genuine noop with nothing claimable', () => {
    plantGuestToken();
    settleGuestOrderClaimSucceeded(accountId, token, {
      status: 'noop',
      claimedOrderCount: 0,
      alreadyClaimedOrderCount: 0,
      remainingEligibleCount: 0,
      truncated: false,
      claimReference: 'gca_x',
    });
    render();
    expect(container.textContent).toBe('');
  });

  it('renders nothing for an idempotent replay whose orders are already linked', () => {
    plantGuestToken();
    settleGuestOrderClaimSucceeded(accountId, token, {
      status: 'noop',
      claimedOrderCount: 0,
      alreadyClaimedOrderCount: 3,
      remainingEligibleCount: 0,
      truncated: false,
      claimReference: 'gca_x',
    });
    render();
    // Already-claimed orders simply appear in the history list itself.
    expect(container.textContent).toBe('');
  });

  it('explains a contact-email mismatch honestly without offering a pointless retry', () => {
    plantGuestToken();
    settleGuestOrderClaimFailed(accountId, token, 'email-mismatch');
    render();

    const text = container.textContent ?? '';
    expect(text).toMatch(/different email address at checkout/i);
    expect(text).not.toMatch(/try again/i);
  });

  it('explains an expired guest token truthfully', () => {
    plantGuestToken();
    settleGuestOrderClaimFailed(accountId, token, 'invalid-token');
    render();
    expect(container.textContent).toMatch(/guest session on this browser has expired/i);
  });

  it('offers a manual retry for transient failures and reruns the bounded claim', async () => {
    plantGuestToken();
    settleGuestOrderClaimFailed(accountId, token, 'unavailable');
    render();

    const button = [...container.querySelectorAll('button')].find((candidate) =>
      candidate.textContent?.includes('Try again'),
    );
    expect(button).toBeTruthy();
    await act(async () => {
      button!.click();
      await Promise.resolve();
    });

    expect(mocks.runGuestOrderClaimAttempt).toHaveBeenCalledTimes(1);
    expect(mocks.runGuestOrderClaimAttempt.mock.calls[0]?.[0]).toBe(accountId);
    expect(mocks.runGuestOrderClaimAttempt.mock.calls[0]?.[1]).toBe(token);
  });

  it('surfaces a truncated bounded claim truthfully with the remaining count', () => {
    plantGuestToken();
    settleGuestOrderClaimSucceeded(accountId, token, {
      status: 'claimed',
      claimedOrderCount: 100,
      alreadyClaimedOrderCount: 0,
      remainingEligibleCount: 42,
      truncated: true,
      claimReference: 'gca_x',
    });
    render();

    const text = container.textContent ?? '';
    expect(text).toMatch(/100 orders have been added/i);
    expect(text).toMatch(/42 more/i);
    expect(
      [...container.querySelectorAll('button')].some((candidate) =>
        candidate.textContent?.includes('Continue linking orders'),
      ),
    ).toBe(true);
  });
});
