// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OrdersPage } from './orders-page';
import { OrderDetailPage } from './order-detail-page';

const mocks = vi.hoisted(() => ({
  auth: {
    status: 'authenticated' as string,
    isAuthenticated: true,
    session: {
      identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
      accessTokenExpiresAtMs: null,
      label: 'buyer@example.com',
    } as null | {
      identityId: string;
      accountId: string;
      accessTokenExpiresAtMs: null;
      label: string;
    },
    isResolving: false,
  },
}));

vi.mock('../../lib/auth/customer-context', () => ({
  useCustomer: () => mocks.auth,
}));

const orderId = 'order_01ARZ3NDEKTSV4RRFFQ69G5F00';
const now = '2026-01-04T10:00:00.000Z';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function orderFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: orderId,
    customerId: 'guest:guest-1',
    statusId: 'confirmed',
    statusLabel: 'confirmed',
    totalItems: 2,
    lineCount: 1,
    items: [
      {
        id: 'oi-1',
        orderId,
        tenantId: 'tenant-1',
        catalogVariantId: 'variant-1',
        quantity: 2,
        unitPrice: '50.00',
        totalPrice: '100.00',
        productName: 'Brake pads',
        variantName: 'Standard',
        createdAt: now,
      },
    ],
    totals: {
      subtotalAmount: '100.00',
      taxAmount: '15.00',
      shippingAmount: '0.00',
      totalAmount: '115.00',
    },
    addresses: {
      shipping: { street: 'Street 1', city: 'Addis Ababa', state: 'Addis Ababa', country: 'ET' },
      billing: { street: 'Street 1', city: 'Addis Ababa', state: 'Addis Ababa', country: 'ET' },
    },
    timestamps: {
      createdAt: now,
      confirmedAt: '2026-01-04T12:00:00.000Z',
      shippedAt: '2026-01-05T09:30:00.000Z',
    },
    statusHistory: [
      { status: 'pending', changedAt: now },
      { status: 'confirmed', changedAt: '2026-01-04T12:00:00.000Z' },
      { status: 'shipped', changedAt: '2026-01-05T09:30:00.000Z' },
    ],
    metadata: { paymentMethod: 'cash_on_delivery' },
    ...overrides,
  };
}

function trackingFixture(overrides: Record<string, unknown> = {}) {
  return {
    orderId,
    fulfillments: [{ id: 'ful-1', method: 'carrier_delivery', status: 'dispatched' }],
    shipments: [
      {
        id: 'ship-1',
        fulfillmentId: 'ful-1',
        carrier: 'EthioPost',
        trackingNumber: 'ET123456',
        status: 'in_transit',
        events: [
          {
            id: 'evt-1',
            shipmentId: 'ship-1',
            eventType: 'shipment_accepted',
            eventTime: '2026-01-05T10:00:00.000Z',
            location: 'Addis Ababa',
            recordedAt: '2026-01-05T10:05:00.000Z',
          },
          {
            id: 'evt-2',
            shipmentId: 'ship-1',
            eventType: 'in_transit',
            eventTime: '2026-01-05T14:00:00.000Z',
            recordedAt: '2026-01-05T14:02:00.000Z',
          },
        ],
      },
    ],
    ...overrides,
  };
}

async function flush(times = 10) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('order tracking surfaces', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  async function render(node: React.ReactNode) {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>{node}</MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  function unauthenticated() {
    mocks.auth = {
      status: 'unauthenticated',
      isAuthenticated: false,
      session: null,
      isResolving: false,
    };
  }

  function storeGuestToken() {
    window.localStorage.setItem('sf.cartSession', 'gst_test-token');
    window.localStorage.setItem(
      'sf.cartSession.expiresAt',
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    );
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    mocks.auth = {
      status: 'authenticated',
      isAuthenticated: true,
      session: {
        identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        accessTokenExpiresAtMs: null,
        label: 'buyer@example.com',
      },
      isResolving: false,
    };
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    container?.remove();
    queryClient?.clear();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('prompts for sign-in when no credential exists at all', async () => {
    unauthenticated();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await render(<OrdersPage />);
    await flush();
    expect(container.textContent).toContain('Sign in to see your orders');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads guest orders with the possession token instead of a session', async () => {
    unauthenticated();
    storeGuestToken();
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith('/orders')) {
        return Promise.resolve(
          jsonResponse(200, {
            orders: [orderFixture()],
            pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrdersPage />);
    await flush();

    const orderCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/orders'));
    expect(orderCall).toBeTruthy();
    expect((orderCall?.[1] as RequestInit).headers).toMatchObject({
      'x-cart-session': 'gst_test-token',
    });
    expect(container.textContent).toContain(orderId);
    expect(container.textContent).toContain('2 items');
    expect(container.textContent).toContain('guest orders tied to this browser');
  });

  it('renders lifecycle milestones and the real delivery tracking projection', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const path = String(url);
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, trackingFixture()));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, orderFixture()));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    // Milestones render as completed steps, not permanent pending state.
    expect(container.textContent).toContain('Confirmed');
    expect(container.textContent).toContain('Shipped');
    expect(container.textContent).not.toContain('Waiting for seller confirmation');

    // Real shipment truth: carrier, tracking number, append-only events.
    expect(container.textContent).toContain('EthioPost');
    expect(container.textContent).toContain('ET123456');
    expect(container.textContent).toContain('Shipment accepted');
    expect(container.textContent).toContain('In transit');
    expect(container.textContent).toContain('Addis Ababa');
  });

  it('states honestly when the seller has not started fulfillment', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const path = String(url);
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, { orderId, fulfillments: [], shipments: [] }));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, orderFixture()));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    expect(container.textContent).toContain('The seller has not started preparing this order yet');
    expect(container.textContent).not.toContain('In transit');
  });

  it('offers receipt confirmation only as a final two-step action and posts the note', async () => {
    const delivered = trackingFixture({
      shipments: [
        {
          ...trackingFixture().shipments[0],
          status: 'delivered',
          deliveryConfirmation: {
            id: 'dc-1',
            shipmentId: 'ship-1',
            deliveredAt: '2026-01-06T11:00:00.000Z',
            createdAt: '2026-01-06T11:01:00.000Z',
          },
        },
      ],
    });
    let postedBody: unknown;
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.includes('/receipt-confirmation') && init?.method === 'POST') {
        postedBody = JSON.parse(String(init.body));
        return Promise.resolve(
          jsonResponse(200, {
            confirmation: {
              id: 'rc-1',
              orderId,
              tenantId: 'tenant-1',
              customerId: 'customer-1',
              note: 'All good',
              confirmedAt: '2026-01-06T12:00:00.000Z',
            },
            idempotentReplay: false,
            escrowRelease: { status: 'released' },
          }),
        );
      }
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, delivered));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, orderFixture()));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    expect(container.textContent).toContain('Confirm you received this order');
    expect(container.textContent).toContain('releases payment to the seller');

    const openButton = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Confirm receipt',
    );
    expect(openButton).toBeTruthy();
    await act(async () => openButton!.click());

    const note = container.querySelector('textarea');
    expect(note).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(note, 'All good');
    note!.dispatchEvent(new Event('input', { bubbles: true }));

    const confirmButton = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Yes, I received everything',
    );
    expect(confirmButton).toBeTruthy();
    await act(async () => confirmButton!.click());
    await flush();

    expect(postedBody).toEqual({ note: 'All good' });
  });

  it('explains a 409 refusal honestly without recording anything', async () => {
    const delivered = trackingFixture({
      shipments: [
        {
          ...trackingFixture().shipments[0],
          status: 'delivered',
          deliveryConfirmation: {
            id: 'dc-1',
            shipmentId: 'ship-1',
            deliveredAt: '2026-01-06T11:00:00.000Z',
            createdAt: '2026-01-06T11:01:00.000Z',
          },
        },
      ],
    });
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.includes('/receipt-confirmation') && init?.method === 'POST') {
        return Promise.resolve(
          jsonResponse(409, { message: 'Tenant delivery or pickup handover is not complete yet' }),
        );
      }
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, delivered));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, orderFixture()));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    const openButton = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Confirm receipt',
    );
    await act(async () => openButton!.click());
    const confirmButton = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Yes, I received everything',
    );
    await act(async () => confirmButton!.click());
    await flush();

    expect(container.textContent).toContain('has not finished the delivery or pickup handover');
    expect(container.textContent).toContain('Nothing was recorded');
  });

  it('shows the immutable receipt confirmation fact when already recorded', async () => {
    const confirmed = trackingFixture({
      receiptConfirmation: {
        id: 'rc-1',
        orderId,
        tenantId: 'tenant-1',
        customerId: 'customer-1',
        confirmedAt: '2026-01-06T12:00:00.000Z',
      },
    });
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const path = String(url);
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, confirmed));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, orderFixture()));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    expect(container.textContent).toContain('Receipt confirmed');
    expect(container.textContent).toContain('This confirmation is final');
    expect(
      [...container.querySelectorAll('button')].find(
        (candidate) => candidate.textContent?.trim() === 'Confirm receipt',
      ),
    ).toBeUndefined();
  });

  it('renders payment coverage truth without implying order state', async () => {
    const covered = orderFixture({
      paymentCoverage: {
        coverageStatus: 'complete',
        amountDueMinor: 11500,
        amountCoveredMinor: 11500,
        currency: 'ETB',
        evaluatedAt: '2026-01-04T12:30:00.000Z',
      },
    });
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const path = String(url);
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, trackingFixture()));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, covered));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    expect(container.textContent).toContain('Paid in full');
    expect(container.textContent).toContain('ETB 115.00');
  });

  it('renders partial coverage with exact covered and due amounts', async () => {
    const partial = orderFixture({
      paymentCoverage: {
        coverageStatus: 'partial',
        amountDueMinor: 11500,
        amountCoveredMinor: 5000,
        currency: 'ETB',
        evaluatedAt: '2026-01-04T12:30:00.000Z',
      },
    });
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const path = String(url);
      if (path.includes(`/orders/${orderId}/tracking`)) {
        return Promise.resolve(jsonResponse(200, trackingFixture()));
      }
      if (path.includes(`/orders/${orderId}`)) {
        return Promise.resolve(jsonResponse(200, partial));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush();

    expect(container.textContent).toContain('Partially paid');
    expect(container.textContent).toContain('ETB 50.00');
    expect(container.textContent).toContain('ETB 115.00');
  });

  it('shows an honest not-found surface for private or expired guest access', async () => {
    unauthenticated();
    storeGuestToken();
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse(404, { message: 'Order not found' })));
    vi.stubGlobal('fetch', fetchMock);

    await render(<OrderDetailPage orderId={orderId} />);
    await flush(20);

    expect(container.textContent).toContain('Order not found');
    expect(container.textContent).toContain('guest session expired');
  });
});
