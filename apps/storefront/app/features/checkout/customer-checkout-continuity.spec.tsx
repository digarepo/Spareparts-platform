// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const checkoutQuote = {
  quoteFingerprint: 'a'.repeat(64),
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
      quoteFingerprint: 'a'.repeat(64),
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
  fetchCheckoutQuote: vi.fn(),
  initiatePaymentSession: vi.fn(),
  navigate: vi.fn(),
  fetchCustomerProfile: vi.fn(),
  fetchCustomerAddresses: vi.fn(),
  upsertCustomerProfile: vi.fn(),
  createCustomerAddress: vi.fn(),
  updateCustomerAddress: vi.fn(),
  clearCart: vi.fn(),
  authState: {
    status: 'authenticated' as 'authenticated' | 'unavailable' | 'unauthenticated' | 'loading',
    isAuthenticated: true,
    session: {
      identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
      accessTokenExpiresAtMs: null,
      label: 'buyer@example.com',
    } as {
      identityId: string;
      accountId: string;
      accessTokenExpiresAtMs: number | null;
      label?: string;
    } | null,
    isResolving: false,
  },
}));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock('../../lib/cart', () => ({
  groupLinesByTenant: (lines: unknown[]) => [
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
    clear: mocks.clearCart,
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
  useCustomer: () => mocks.authState,
}));
vi.mock('../../lib/customer/customer-client', () => ({
  fetchCustomerProfile: mocks.fetchCustomerProfile,
  fetchCustomerAddresses: mocks.fetchCustomerAddresses,
  upsertCustomerProfile: mocks.upsertCustomerProfile,
  createCustomerAddress: mocks.createCustomerAddress,
  updateCustomerAddress: mocks.updateCustomerAddress,
}));

import { CheckoutPage } from './checkout-page';

const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const homeId = '01ARZ3NDEKTSV4RRFFQ69G5FAY';
const officeId = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';
const now = '2026-01-01T00:00:00.000Z';

function profile(overrides: Record<string, unknown> = {}) {
  return {
    accountId,
    displayName: 'Abebe Bikila',
    phone: '+251911223344',
    defaultAddressId: homeId,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function address(id: string, label: string, street: string, isDefault: boolean) {
  return {
    id,
    label,
    recipientName: 'Abebe Bikila',
    recipientPhone: '+251911223344',
    country: 'ET',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    subCity: label === 'Home' ? 'Bole' : 'Nifas Silk',
    woreda: '03',
    street,
    deliveryNotes: label === 'Home' ? 'Call on arrival' : null,
    isDefault,
    createdAt: now,
    updatedAt: now,
  };
}

function input(container: HTMLElement, id: string, value: string) {
  const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
  expect(element, `input ${id}`).toBeTruthy();
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(prototype.prototype, 'value')?.set;
  setter?.call(element, value);
  element!.dispatchEvent(new Event('input', { bubbles: true }));
}

function value(container: HTMLElement, id: string) {
  return container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)?.value;
}

async function click(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  expect(button, `button ${text}`).toBeTruthy();
  await act(async () => button!.click());
}

async function flush(times = 4) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('authenticated checkout continuity', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  async function renderCheckout() {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/checkout']}>
            <CheckoutPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  async function completeContactAndShipping() {
    input(container, 'fullName', 'Abebe Bikila');
    input(container, 'phone', '0911223344');
    input(container, 'email', 'buyer@example.com');
    await click(container, 'Continue to shipping');
    input(container, 'street', 'Bole Road');
    input(container, 'city', 'Addis Ababa');
    input(container, 'state', 'Addis Ababa');
    await click(container, 'Review order');
    await flush(3);
  }

  async function enableSaveAndLabel(label = 'Office') {
    const checkbox = container.querySelector<HTMLButtonElement>('#save-checkout-details');
    expect(checkbox).toBeTruthy();
    expect(checkbox?.disabled).toBe(false);
    await act(async () => checkbox!.click());
    await flush(2);
    input(container, 'checkout-new-address-label', label);
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.authState = {
      status: 'authenticated',
      isAuthenticated: true,
      session: {
        identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        accountId,
        accessTokenExpiresAtMs: null,
        label: 'buyer@example.com',
      },
      isResolving: false,
    };
    mocks.placeOrder.mockResolvedValue({ orders: [{ id: 'order-1' }] });
    mocks.fetchCheckoutQuote.mockResolvedValue(checkoutQuote);
    mocks.initiatePaymentSession.mockResolvedValue({});
    mocks.fetchCustomerProfile.mockResolvedValue({ profile: null });
    mocks.fetchCustomerAddresses.mockResolvedValue({ addresses: [] });
    mocks.upsertCustomerProfile.mockResolvedValue({ profile: profile() });
    mocks.createCustomerAddress.mockResolvedValue({
      address: address(officeId, 'Office', 'Office Road', false),
    });
    mocks.updateCustomerAddress.mockResolvedValue({
      address: address(homeId, 'Home', 'Changed', true),
    });
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    container?.remove();
    queryClient?.clear();
    vi.clearAllMocks();
  });

  it('prefills profile and default address, and lets the customer choose another saved address', async () => {
    mocks.fetchCustomerProfile.mockResolvedValue({ profile: profile() });
    mocks.fetchCustomerAddresses.mockResolvedValue({
      addresses: [
        address(homeId, 'Home', 'Bole Road', true),
        address(officeId, 'Office', 'Office Road', false),
      ],
    });
    await renderCheckout();
    await flush(6);

    expect(value(container, 'fullName')).toBe('Abebe Bikila');
    expect(value(container, 'phone')).toBe('+251911223344');
    expect(value(container, 'email')).toBe('buyer@example.com');

    await click(container, 'Continue to shipping');
    expect(value(container, 'street')).toBe('Bole Road');
    expect(value(container, 'city')).toBe('Addis Ababa');
    expect(value(container, 'deliveryNotes')).toBe('Call on arrival');
    expect(container.textContent).toContain('You can edit any field below for this order');

    await click(container, 'Office');
    expect(value(container, 'street')).toBe('Office Road');
    expect(value(container, 'subCity')).toBe('Nifas Silk');
  });

  it('preserves edited contact fields while prefilling untouched fields when saved details load later', async () => {
    let resolveProfile!: (value: unknown) => void;
    let resolveAddresses!: (value: unknown) => void;
    mocks.fetchCustomerProfile.mockReturnValue(
      new Promise((resolve) => {
        resolveProfile = resolve;
      }),
    );
    mocks.fetchCustomerAddresses.mockReturnValue(
      new Promise((resolve) => {
        resolveAddresses = resolve;
      }),
    );
    await renderCheckout();

    input(container, 'fullName', 'Typed First');
    resolveProfile({ profile: profile() });
    resolveAddresses({ addresses: [address(homeId, 'Home', 'Bole Road', true)] });
    await flush(6);

    expect(value(container, 'fullName')).toBe('Typed First');
    expect(value(container, 'phone')).toBe('+251911223344');
    expect(mocks.fetchCustomerProfile).toHaveBeenCalledOnce();
  });

  it('preserves edited shipping fields while prefilling untouched default-address fields', async () => {
    let resolveAddresses!: (value: unknown) => void;
    mocks.fetchCustomerProfile.mockResolvedValue({ profile: profile() });
    mocks.fetchCustomerAddresses.mockReturnValue(
      new Promise((resolve) => {
        resolveAddresses = resolve;
      }),
    );
    await renderCheckout();
    await flush(6);

    input(container, 'fullName', 'Customer Edit');
    await click(container, 'Continue to shipping');
    input(container, 'street', 'Typed Street');

    resolveAddresses({ addresses: [address(homeId, 'Home', 'Bole Road', true)] });
    await flush(6);

    expect(value(container, 'street')).toBe('Typed Street');
    expect(value(container, 'city')).toBe('Addis Ababa');
    expect(value(container, 'state')).toBe('Addis Ababa');
    expect(value(container, 'deliveryNotes')).toBe('Call on arrival');
  });

  it('persists consented profile and address details only after order placement succeeds', async () => {
    await renderCheckout();
    await flush(5);
    await completeContactAndShipping();
    await enableSaveAndLabel('Office');

    let resolveOrder!: (value: { orders: Array<{ id: string }> }) => void;
    mocks.placeOrder.mockReturnValue(
      new Promise((resolve) => {
        resolveOrder = resolve;
      }),
    );
    await click(container, 'Place order');
    await flush(3);

    expect(mocks.placeOrder).toHaveBeenCalledOnce();
    expect(mocks.upsertCustomerProfile).not.toHaveBeenCalled();
    expect(mocks.createCustomerAddress).not.toHaveBeenCalled();

    resolveOrder({ orders: [{ id: 'order-1' }] });
    await flush(10);

    expect(mocks.upsertCustomerProfile).toHaveBeenCalledWith({
      displayName: 'Abebe Bikila',
      phone: '+251911223344',
    });
    expect(mocks.createCustomerAddress).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Office',
        recipientName: 'Abebe Bikila',
        recipientPhone: '+251911223344',
        street: 'Bole Road',
      }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith('/checkout/success?orders=order-1');
  });

  it('does not write profile or address data when order placement fails', async () => {
    mocks.placeOrder.mockRejectedValue(new Error('order failed'));
    await renderCheckout();
    await flush(5);
    await completeContactAndShipping();
    await enableSaveAndLabel('Office');

    await click(container, 'Place order');
    await flush(8);

    expect(mocks.upsertCustomerProfile).not.toHaveBeenCalled();
    expect(mocks.createCustomerAddress).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Could not place the order');
  });

  it('keeps the successful order outcome when preference persistence fails', async () => {
    mocks.upsertCustomerProfile.mockRejectedValue(new Error('preference write failed'));
    mocks.createCustomerAddress.mockRejectedValue(new Error('address write failed'));
    await renderCheckout();
    await flush(5);
    await completeContactAndShipping();
    await enableSaveAndLabel('Office');

    await click(container, 'Place order');
    await flush(10);

    expect(mocks.upsertCustomerProfile).toHaveBeenCalled();
    expect(mocks.createCustomerAddress).toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith('/checkout/success?orders=order-1');
  });

  it('degrades auth unavailability without account persistence controls or checkout blocking', async () => {
    mocks.authState = {
      status: 'unavailable',
      isAuthenticated: false,
      session: null,
      isResolving: false,
    };
    await renderCheckout();
    await flush(3);

    expect(container.textContent).toContain('Account details are unavailable right now');
    expect(container.textContent).not.toContain('Save this information for next time');
    expect(mocks.fetchCustomerProfile).not.toHaveBeenCalled();
    expect(mocks.fetchCustomerAddresses).not.toHaveBeenCalled();

    await completeContactAndShipping();
    expect(container.textContent).toContain('Place order');
  });
});
