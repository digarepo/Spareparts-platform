// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authState: {
    status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable',
    isAuthenticated: true,
    session: {
      identityId: 'id-1',
      accountId: 'acc-1',
      accessTokenExpiresAtMs: null,
    } as {
      identityId: string;
      accountId: string;
      accessTokenExpiresAtMs: number | null;
    } | null,
  },
  syncLinesToServer: vi.fn(),
  validateServerCart: vi.fn(),
}));

vi.mock('../auth/customer-context', () => ({
  useCustomer: () => mocks.authState,
}));

vi.mock('./server-cart', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./server-cart')>();
  return {
    ...actual,
    syncLinesToServer: mocks.syncLinesToServer,
    validateServerCart: mocks.validateServerCart,
  };
});

import {
  beginGuestCartMerge,
  resetGuestCartMergeState,
  settleGuestCartMergeSucceeded,
} from './guest-merge-state';
import type { CartLine } from './cart-model';
import { useServerCartSync } from './use-server-cart-sync';

const accountId = 'acc-1';
const token = 'guest-token-1';

function plantGuestToken() {
  window.localStorage.setItem('sf.cartSession', token);
  window.localStorage.setItem(
    'sf.cartSession.expiresAt',
    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  );
}

function line(): CartLine {
  return {
    lineId: 'line-1',
    tenantId: 'tenant-1',
    catalogVariantId: 'variant-1',
    productId: 'product-1',
    productName: 'Brake pads',
    variantName: 'Front',
    quantity: 1,
    observedUnitPrice: 100,
    addedAt: '2026-01-01T00:00:00.000Z',
  };
}

function Probe({ lines }: { lines: CartLine[] }) {
  const state = useServerCartSync(lines, true);
  return (
    <output data-testid="probe" data-server-ready={String(state.serverReady)}>
      {state.checking ? 'checking' : 'idle'}
    </output>
  );
}

async function flush(times = 6) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('useServerCartSync conversion gate', () => {
  let container: HTMLDivElement;
  let root: Root;

  function render(lines: CartLine[] = [line()]) {
    act(() => {
      root.render(<Probe lines={lines} />);
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    resetGuestCartMergeState();
    vi.clearAllMocks();
    mocks.authState.status = 'authenticated';
    mocks.authState.isAuthenticated = true;
    mocks.authState.session = { identityId: 'id-1', accountId, accessTokenExpiresAtMs: null };
    mocks.syncLinesToServer.mockResolvedValue({
      cart: { customerId: accountId, carts: [], itemCount: 1, grandTotal: '100.00' },
      outcomes: [],
    });
    mocks.validateServerCart.mockResolvedValue({ lines: [], checkoutReady: true, hasLines: true });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('holds the full-replacement sync while a merge is owed, then runs after settlement', async () => {
    plantGuestToken();
    render();

    // Even before any conversion effect has run, the gate is closed: firing
    // the full-replacement sync now would overwrite the merge outcome.
    await flush(2);
    expect(mocks.syncLinesToServer).not.toHaveBeenCalled();

    act(() => {
      beginGuestCartMerge(accountId, token);
    });
    await flush(2);
    expect(mocks.syncLinesToServer).not.toHaveBeenCalled();

    act(() => {
      settleGuestCartMergeSucceeded(accountId, token, {
        requiresValidation: false,
        absorbed: true,
      });
    });
    await flush();
    expect(mocks.syncLinesToServer).toHaveBeenCalledTimes(1);
  });

  it('clears pre-merge validation truth while the merge is in flight', async () => {
    // No token initially: the ordinary signed-in sync runs and validation
    // becomes available.
    render();
    await flush();
    expect(mocks.syncLinesToServer).toHaveBeenCalledTimes(1);
    expect(container.querySelector('output')?.dataset.serverReady).toBe('true');

    // A guest token appearing mid-session (e.g. restored tab state) makes a
    // merge owed: validation must be honestly withdrawn instead of acting on
    // pre-merge truth.
    plantGuestToken();
    render();
    await flush(2);
    expect(container.querySelector('output')?.dataset.serverReady).toBe('false');
  });

  it('syncs normally for guests regardless of merge state', async () => {
    plantGuestToken();
    mocks.authState.status = 'unauthenticated';
    mocks.authState.isAuthenticated = false;
    mocks.authState.session = null;
    render();
    await flush();
    expect(mocks.syncLinesToServer).toHaveBeenCalledTimes(1);
  });
});
