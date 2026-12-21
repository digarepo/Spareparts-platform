// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const quoteFingerprint = 'a'.repeat(64);
const checkoutQuote = {
  quoteFingerprint,
  generatedAt: '2026-01-01T00:00:00.000Z',
  currency: 'ETB',
  priceTaxTreatment: 'inclusive',
  vatRate: '0.15',
  carts: [
    {
      cartId: 'cart-1',
      tenantId: 'tenant-1',
      tenantName: 'Seller',
      lineCount: 1,
      totalUnits: 1,
      currency: 'ETB',
      merchandiseSubtotalAmount: '750.00',
      taxAmount: '97.83',
      shippingAmount: '50.00',
      totalAmount: '800.00',
      vatIncluded: true,
      quoteFingerprint,
    },
  ],
  totals: {
    lineCount: 1,
    totalUnits: 1,
    currency: 'ETB',
    merchandiseSubtotalAmount: '750.00',
    taxAmount: '97.83',
    shippingAmount: '50.00',
    totalAmount: '800.00',
  },
};

const mocks = vi.hoisted(() => ({
  placeOrder: vi.fn(),
  initiatePaymentSession: vi.fn(),
  fetchCheckoutQuote: vi.fn(),
}));
const { placeOrder, initiatePaymentSession, fetchCheckoutQuote } = mocks;

vi.mock('../../lib/cart', () => ({
  groupLinesByTenant: (lines: any[]) => [
    {
      tenantId: 'tenant-1',
      tenantName: 'Seller',
      lines,
      itemCount: 1,
      subtotal: 750,
    },
  ],
  placeOrder: mocks.placeOrder,
  fetchCheckoutQuote: mocks.fetchCheckoutQuote,
  useCart: () => ({
    lines: [
      {
        lineId: 'line-1',
        tenantId: 'tenant-1',
        tenantName: 'Seller',
        catalogVariantId: 'variant-1',
        productId: 'product-1',
        productName: 'Oil filter',
        variantName: 'Standard',
        quantity: 1,
        observedUnitPrice: 750,
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    hydrated: true,
    itemCount: 1,
    subtotal: 750,
    clear: vi.fn(),
  }),
  useServerCartSync: () => ({
    validation: { checkoutReady: true },
    staleDiffs: [],
    unsyncedOutcomes: [],
    syncError: null,
    checking: false,
    hasDiffs: false,
    serverReady: true,
  }),
  validateServerCart: vi.fn().mockResolvedValue({ checkoutReady: true }),
}));

vi.mock('../../lib/payment/payment-client', () => ({
  fetchPaymentMethods: vi.fn().mockResolvedValue({ methods: ['mobile_money', 'bank_transfer'] }),
  initiatePaymentSession: mocks.initiatePaymentSession,
  paymentSessionKey: () => 'payment-session-key',
}));
vi.mock('../../lib/payment/payment-checkout-context', () => ({
  storePaymentCheckoutContexts: vi.fn(),
}));
vi.mock('../../lib/auth/customer-context', () => ({
  useCustomer: () => ({
    status: 'unauthenticated',
    session: null,
    isAuthenticated: false,
    isResolving: false,
  }),
}));

import { CheckoutPage } from './checkout-page';

function input(container: HTMLElement, id: string, value: string) {
  const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
  expect(element).toBeTruthy();
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(prototype.prototype, 'value')?.set;
  setter?.call(element, value);
  element!.dispatchEvent(new Event('input', { bubbles: true }));
}

async function flushAsyncWork() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function click(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}

describe('STOREUI12-201 guest checkout smoke', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    placeOrder.mockResolvedValue({ orders: [{ id: 'order-1' }] });
    initiatePaymentSession.mockResolvedValue({});
    fetchCheckoutQuote.mockResolvedValue(checkoutQuote);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it('completes guest checkout through payment initiation without account creation', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/checkout']}>
            <CheckoutPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(container.textContent).toContain('Contact');
    expect(container.textContent).not.toContain('Sign in required');

    input(container, 'fullName', 'Guest Customer');
    input(container, 'phone', '0911223344');
    input(container, 'email', 'guest@example.com');
    await click(container, 'Continue to shipping');

    input(container, 'street', 'Bole Road');
    input(container, 'city', 'Addis Ababa');
    input(container, 'state', 'Addis Ababa');
    await click(container, 'Review order');
    await flushAsyncWork();

    expect(container.textContent).toContain('Total payable');
    expect(container.textContent).toContain('ETB 800.00');
    expect(container.textContent).toContain('VAT included in item prices');
    expect(container.textContent).not.toContain('Save this information for next time');
    const mobileMoney = container.querySelector<HTMLInputElement>('input[value="mobile_money"]');
    expect(mobileMoney).toBeTruthy();
    await act(async () => mobileMoney!.click());
    await click(container, 'Place order and start payment');
    await flushAsyncWork();

    expect(placeOrder).toHaveBeenCalledOnce();
    expect(placeOrder).toHaveBeenCalledWith(expect.objectContaining({ quoteFingerprint }));
    expect(initiatePaymentSession).toHaveBeenCalledWith(
      expect.objectContaining({ orderIds: ['order-1'], method: 'mobile_money' }),
    );
  });

  it('remembers the guest checkout contact email for optional post-checkout account creation', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/checkout']}>
            <CheckoutPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    input(container, 'fullName', 'Guest Customer');
    input(container, 'phone', '0911223344');
    input(container, 'email', 'guest@example.com');
    await click(container, 'Continue to shipping');

    input(container, 'street', 'Bole Road');
    input(container, 'city', 'Addis Ababa');
    input(container, 'state', 'Addis Ababa');
    await click(container, 'Review order');
    await flushAsyncWork();
    await click(container, 'Place order');
    await flushAsyncWork();

    const raw = window.sessionStorage.getItem('sf.guestCheckoutContact');
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toMatchObject({ email: 'guest@example.com', orderIds: ['order-1'] });
  });
});
