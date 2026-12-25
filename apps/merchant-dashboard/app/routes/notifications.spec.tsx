// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NotificationsRoute from './notifications';
import { MerchantAuthContext } from '../lib/auth/merchant-auth-context';
import type { MerchantAuthState } from '../lib/auth/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

function authState(): MerchantAuthState {
  return {
    status: 'authenticated',
    user: {
      identityId: 'identity-1',
      accountId: 'account-1',
      scope: 'tenant',
      roles: [],
      permissions: ['act:orders'],
    },
  };
}

const ENTRY_ID = '01HZY0J8X2J4ZQ0M3Y4P7X9K1A';
const ORDER_ID = '01HZY0J8X2J4ZQ0M3Y4P7X9K1B';

function notificationListResponse(overrides: Record<string, unknown> = {}) {
  return {
    items: [
      {
        id: ENTRY_ID,
        kind: 'order_action_required',
        title: 'New order needs confirmation',
        body: 'A buyer is waiting for your store to confirm this order.',
        reminderStage: 'initial',
        orderId: ORDER_ID,
        orderStatus: 'pending',
        deepLink: `/orders/${ORDER_ID}`,
        readAt: null,
        createdAt: new Date().toISOString(),
        ...overrides,
      },
    ],
    nextCursor: null,
    unreadCount: 1,
  };
}

function mockFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Response | null) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = handler(input, init);
    if (response) return response;
    return new Response(JSON.stringify({ message: 'not found' }), { status: 404 });
  });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function renderRoute() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MerchantAuthContext.Provider
          value={{
            state: authState(),
            refreshAuth: async () => undefined,
            clearLocalSession: () => undefined,
          }}
        >
          <MemoryRouter initialEntries={['/notifications']}>
            <NotificationsRoute />
          </MemoryRouter>
        </MerchantAuthContext.Provider>
      </QueryClientProvider>,
    );
  });
  return { container, root };
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe('notifications route', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.setItem('pa.accessToken', 'test-access-token');
  });

  it('renders notification history with unread state and next-action guidance', async () => {
    mockFetch((input) => {
      const url = String(input);
      if (url.includes('/tenant/notifications')) return jsonResponse(notificationListResponse());
      return null;
    });
    const { container } = await renderRoute();
    await flush();

    expect(container.textContent).toContain('New order needs confirmation');
    expect(container.textContent).toContain('review and confirm or decline');
    expect(container.textContent).toContain('Unread');
    expect(container.textContent).toContain('1 unread');
  });

  it('shows actionable guidance that never implies reading completes work', async () => {
    mockFetch((input) => {
      const url = String(input);
      if (url.includes('/tenant/notifications'))
        return jsonResponse(
          notificationListResponse({ orderStatus: 'confirmed', readAt: new Date().toISOString() }),
        );
      return null;
    });
    const { container } = await renderRoute();
    await flush();

    expect(container.textContent).toContain('prepare the order for handover');
    expect(container.textContent).not.toContain('Unread');
  });

  it('renders the empty state when no notifications exist', async () => {
    mockFetch((input) => {
      const url = String(input);
      if (url.includes('/tenant/notifications'))
        return jsonResponse({ items: [], nextCursor: null, unreadCount: 0 });
      return null;
    });
    const { container } = await renderRoute();
    await flush();

    expect(container.textContent).toContain('No notifications yet');
    expect(container.textContent).toContain('even if push notifications are unavailable');
  });

  it('marks the notification read when opened without blocking navigation', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    mockFetch((input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET' });
      if (url.includes('/read') && init?.method === 'POST') {
        return jsonResponse({ id: ENTRY_ID, readAt: new Date().toISOString() }, 200);
      }
      if (url.includes('/tenant/notifications')) return jsonResponse(notificationListResponse());
      return null;
    });
    const { container } = await renderRoute();
    await flush();

    const link = container.querySelector('li a');
    expect(link).toBeTruthy();
    expect(link!.getAttribute('href')).toBe(`/orders/${ORDER_ID}`);
    await act(async () => {
      link!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();

    expect(
      calls.some(
        (call) =>
          call.url.includes(`/tenant/notifications/${ENTRY_ID}/read`) && call.method === 'POST',
      ),
    ).toBe(true);
    // Reads never touch order resources.
    expect(
      calls.some((call) => call.url.includes('/tenant/orders/') && call.method !== 'GET'),
    ).toBe(false);
  });
});
