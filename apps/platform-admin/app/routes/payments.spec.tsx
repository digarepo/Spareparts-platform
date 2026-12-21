// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '../lib/query/query-client';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import PaymentsRoute from './payments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

const metrics = {
  generatedAt: '2026-11-30T12:00:00.000Z',
  window: '7d',
  payments: {
    total: 4,
    byStatus: [
      { status: 'succeeded', count: 3 },
      { status: 'failed', count: 1 },
    ],
    byProvider: [{ provider: 'sandbox', count: 4 }],
  },
  succeededByCurrency: [{ currency: 'ETB', count: 3, amount: '1250.50' }],
  providerEvents: {
    total: 5,
    byProcessingStatus: [
      { status: 'processed', count: 4 },
      { status: 'failed', count: 1 },
    ],
  },
};

const EVENT_ID = '01JB00000000000000000000AA';
const eventsPage = {
  events: [
    {
      id: EVENT_ID,
      provider: 'sandbox',
      eventType: 'payment.completed',
      occurredAt: '2026-11-30T10:00:00.000Z',
      receivedAt: '2026-11-30T10:00:01.000Z',
      processingStatus: 'processed',
      paymentReference: '01JB00000000000000000000BB',
      attemptReference: '01JB00000000000000000000CC',
    },
  ],
  hasMore: false,
  nextCursor: null,
};

const collectionsPage = {
  collections: [
    {
      id: '01JB00000000000000000000EE',
      orderReference: '01JB00000000000000000000FF',
      status: 'recorded',
      currency: 'ETB',
      expectedAmount: '240.00',
      collectedAmount: '240.00',
      collectedAt: '2026-11-30T11:00:00.000Z',
      receiptReference: 'RCPT-1',
      recordedAt: '2026-11-30T11:05:00.000Z',
      reversedAt: null,
      reversalReason: null,
    },
    {
      id: '01JB00000000000000000000EG',
      orderReference: '01JB00000000000000000000FH',
      status: 'reversed',
      currency: 'ETB',
      expectedAmount: '92.00',
      collectedAmount: '92.00',
      collectedAt: '2026-11-29T11:00:00.000Z',
      receiptReference: null,
      recordedAt: '2026-11-29T11:05:00.000Z',
      reversedAt: '2026-11-29T12:00:00.000Z',
      reversalReason: 'Customer paid by bank transfer instead',
    },
  ],
  hasMore: false,
  nextCursor: null,
};

const detail = {
  event: {
    ...eventsPage.events[0],
    providerEventDigest: 'a1b2c3d4e5f60708',
    sessionReference: null,
    processingError: null,
    createdAt: '2026-11-30T10:00:01.000Z',
    updatedAt: '2026-11-30T10:00:02.000Z',
  },
  payment: {
    reference: '01JB00000000000000000000BB',
    orderReference: '01JB00000000000000000000DD',
    status: 'succeeded',
    provider: 'sandbox',
    currency: 'ETB',
    amount: '450.00',
    createdAt: '2026-11-30T09:00:00.000Z',
    updatedAt: '2026-11-30T10:00:01.000Z',
    attempts: [
      {
        reference: '01JB00000000000000000000CC',
        status: 'completed',
        failureReason: null,
        providerIntentDigest: 'f1e2d3c4b5a69708',
        providerPaymentDigest: null,
        createdAt: '2026-11-30T09:00:00.000Z',
        completedAt: '2026-11-30T10:00:00.000Z',
      },
    ],
  },
};

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function settleQueries(client: ReturnType<typeof createAdminQueryClient>) {
  let idle = 0;
  for (let attempt = 0; attempt < 100 && idle < 3; attempt++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    idle = client.isFetching() === 0 ? idle + 1 : 0;
  }
  expect(client.isFetching()).toBe(0);
}

async function render(
  permissions: string[],
  options: {
    path?: string;
    metricsStatus?: number;
    eventsStatus?: number;
    detailStatus?: number;
  } = {},
) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    const target = String(url);
    const body = target.includes('/events/')
      ? detail
      : target.includes('/events')
        ? eventsPage
        : target.includes('/collections')
          ? collectionsPage
          : metrics;
    const status = target.includes('/events/')
      ? (options.detailStatus ?? 200)
      : target.includes('/events')
        ? (options.eventsStatus ?? 200)
        : (options.metricsStatus ?? 200);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = createAdminQueryClient();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <PlatformAuthContext.Provider
          value={{
            state: {
              status: 'authenticated',
              user: {
                accountId: 'staff',
                identityId: 'staff',
                scope: 'platform',
                roles: [],
                permissions,
              },
            },
            refreshAuth: async () => {},
            clearLocalSession: () => {},
          }}
        >
          <MemoryRouter initialEntries={[options.path ?? '/payments']}>
            <PaymentsRoute />
          </MemoryRouter>
        </PlatformAuthContext.Provider>
      </QueryClientProvider>,
    );
  });
  await settleQueries(client);
  return { container, fetchMock, client };
}

describe('PaymentsRoute', () => {
  it('renders aggregate metrics with privacy-safe defaults', async () => {
    const { container } = await render(['view:payments']);
    expect(container.textContent).toContain('Payments');
    expect(container.textContent).toContain('succeeded: 3');
    expect(container.textContent).toContain('ETB 1,250.50');
    expect(container.textContent).toContain('Restricted');
    expect(container.textContent).not.toContain('payment.completed');
  });

  it('switches metrics windows through URL state', async () => {
    const { container, fetchMock } = await render(['view:payments'], {
      path: '/payments?window=24h',
    });
    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested.some((url) => url.includes('window=24h'))).toBe(true);
    expect(container.textContent).toContain('Last 30 days');
  });

  it('does not request event data without the event-list permission', async () => {
    const { fetchMock } = await render(['view:payments']);
    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested.some((url) => url.includes('/admin/payments/events'))).toBe(false);
  });

  it('lists recent events and drills down with elevated access', async () => {
    const { container } = await render(
      ['view:payments', 'view:payment-events', 'view:payment-event-detail'],
      { path: `/payments?event=${EVENT_ID}` },
    );
    expect(container.textContent).toContain('payment.completed');
    expect(container.textContent).toContain('a1b2c3d4e5f60708');
    expect(container.textContent).toContain('ETB 450.00');
    expect(container.textContent).toContain('01JB00000000000000000000BB');
  });

  it('shows the drilldown restriction for list-only actors', async () => {
    const { container, fetchMock } = await render(['view:payments', 'view:payment-events'], {
      path: `/payments?event=${EVENT_ID}`,
    });
    expect(container.textContent).toContain('Event drilldown requires additional permission');
    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested.some((url) => url.includes(`/events/${EVENT_ID}`))).toBe(false);
  });

  it('renders an explicit error state instead of metrics on failure', async () => {
    const { container } = await render(['view:payments'], { metricsStatus: 403 });
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('succeeded: 3');
  });

  it('lists cash collections with recorded and reversed states', async () => {
    const { container } = await render(['view:payments', 'view:payment-events']);
    expect(container.textContent).toContain('Cash on delivery collections');
    expect(container.textContent).toContain('ETB 240.00');
    expect(container.textContent).toContain('RCPT-1');
    expect(container.textContent).toContain('Reversed: Customer paid by bank transfer instead');
  });

  it('does not request collections without the event-list permission', async () => {
    const { fetchMock } = await render(['view:payments']);
    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested.some((url) => url.includes('/admin/payments/collections'))).toBe(false);
  });

  it('never renders sensitive payment fields', async () => {
    const { container } = await render(
      ['view:payments', 'view:payment-events', 'view:payment-event-detail'],
      { path: `/payments?event=${EVENT_ID}` },
    );
    for (const forbidden of [
      '4111111111111111',
      'payer@example.com',
      'customerId',
      'rawPayload',
      'pi_secret',
    ]) {
      expect(container.textContent).not.toContain(forbidden);
    }
  });
});
