// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AddressesPage } from './addresses-page';
import { ProfilePage } from './profile-page';

const mocks = vi.hoisted(() => ({
  auth: {
    status: 'authenticated' as const,
    isAuthenticated: true,
    session: {
      identityId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      accountId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
      accessTokenExpiresAtMs: null,
      label: 'buyer@example.com',
    },
    isResolving: false,
  },
}));

vi.mock('../../lib/auth/customer-context', () => ({
  useCustomer: () => mocks.auth,
}));

const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const homeId = '01ARZ3NDEKTSV4RRFFQ69G5FAY';
const officeId = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';
const now = '2026-01-01T00:00:00.000Z';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function profile(defaultAddressId: string | null = null) {
  return {
    accountId,
    displayName: 'Abebe Bikila',
    phone: '+251911223344',
    defaultAddressId,
    createdAt: now,
    updatedAt: now,
  };
}

function address(id: string, label: string, isDefault = false) {
  return {
    id,
    label,
    recipientName: 'Abebe Bikila',
    recipientPhone: '+251911223344',
    country: 'ET',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    subCity: 'Bole',
    woreda: '03',
    street: `${label} Street`,
    deliveryNotes: null,
    isDefault,
    createdAt: now,
    updatedAt: now,
  };
}

function input(container: HTMLElement, label: string, value: string) {
  const labelElement = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const id = labelElement?.getAttribute('for');
  expect(id).toBeTruthy();
  const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id="${id}"]`);
  expect(element).toBeTruthy();
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(prototype.prototype, 'value')?.set;
  setter?.call(element, value);
  element!.dispatchEvent(new Event('input', { bubbles: true }));
}

async function click(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  expect(button, `button ${text}`).toBeTruthy();
  await act(async () => button!.click());
}

async function clickWithin(element: Element, text: string) {
  const button = [...element.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  expect(button, `button ${text}`).toBeTruthy();
  await act(async () => button!.click());
}

async function flush(times = 10) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('customer profile and address account surfaces', () => {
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

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.auth = {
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
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    container?.remove();
    queryClient?.clear();
    vi.unstubAllGlobals();
  });

  it.each([
    ['loading', 'Checking your session'],
    ['unavailable', 'We could not check your session'],
    ['unauthenticated', 'Sign in to manage your profile'],
  ])('shows the profile %s access state', (status, copy) => {
    mocks.auth = { ...mocks.auth, status, isAuthenticated: false, session: null } as never;
    return render(<ProfilePage />).then(() => {
      expect(container.textContent).toContain(copy);
    });
  });

  it.each([
    ['loading', 'Checking your session'],
    ['unavailable', 'We could not check your session'],
    ['unauthenticated', 'Sign in to manage addresses'],
  ])('shows the addresses %s access state', (status, copy) => {
    mocks.auth = { ...mocks.auth, status, isAuthenticated: false, session: null } as never;
    return render(<AddressesPage />).then(() => {
      expect(container.textContent).toContain(copy);
    });
  });

  it('validates the profile accessibly and saves a canonical Ethiopian phone', async () => {
    const fetchMock = vi.fn().mockImplementation((url, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith('/customer/profile') && init?.method === 'PUT') {
        return Promise.resolve(jsonResponse(200, { profile: profile() }));
      }
      if (path.endsWith('/customer/profile')) {
        return Promise.resolve(jsonResponse(200, { profile: null }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    await render(<ProfilePage />);
    await flush();
    expect(container.textContent).not.toContain('Loading profile');

    input(container, 'Display name', 'Abebe Bikila');
    input(container, 'Phone', '12345');
    await click(container, 'Save profile');

    expect(container.textContent).toContain('Enter a valid Ethiopian mobile number');
    const phoneLabel = [...container.querySelectorAll('label')].find(
      (candidate) => candidate.textContent === 'Phone',
    );
    const phoneInput = container.querySelector(`[id="${phoneLabel?.getAttribute('for') ?? ''}"]`);
    expect(phoneInput?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(phoneInput);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    input(container, 'Phone', '0911 223 344');
    await click(container, 'Save profile');
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const init = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      displayName: 'Abebe Bikila',
      phone: '+251911223344',
    });
    expect(container.textContent).toContain('Profile saved.');
  });

  it('creates an address through the validated form without making it default implicitly', async () => {
    let addresses: unknown[] = [];
    const fetchMock = vi.fn().mockImplementation((url, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith('/customer/addresses') && init?.method === 'POST') {
        addresses = [address(homeId, 'Home', false)];
        return Promise.resolve(jsonResponse(201, { address: addresses[0] }));
      }
      if (path.endsWith('/customer/addresses')) {
        return Promise.resolve(jsonResponse(200, { addresses }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    await render(<AddressesPage />);
    await flush();

    await click(container, 'Add your first address');
    input(container, 'Address label', 'Home');
    input(container, 'Recipient name', 'Abebe Bikila');
    input(container, 'Recipient phone', '12345');
    input(container, 'Street address', 'Bole Road');
    input(container, 'City', 'Addis Ababa');
    input(container, 'State or region', 'Addis Ababa');
    await click(container, 'Add address');

    expect(container.textContent).toContain('Enter a valid Ethiopian mobile number');
    expect(
      fetchMock.mock.calls.filter(([, init]) => (init as RequestInit)?.method === 'POST'),
    ).toHaveLength(0);

    input(container, 'Recipient phone', '0911223344');
    await click(container, 'Add address');
    await flush(5);

    const postCall = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit)?.method === 'POST',
    );
    expect(postCall).toBeTruthy();
    expect(JSON.parse(String((postCall?.[1] as RequestInit).body))).toMatchObject({
      label: 'Home',
      recipientPhone: '+251911223344',
      country: 'ET',
    });
    expect(container.textContent).toContain('Set as default');
    expect(container.textContent).not.toContain('Default');
  });

  it('lists, edits, explicitly defaults, and confirms archival of saved addresses', async () => {
    let homeDefault = true;
    const fetchMock = vi.fn().mockImplementation((url, init?: RequestInit) => {
      const path = String(url);
      const method = init?.method ?? 'GET';
      if (path.endsWith(`/customer/addresses/${officeId}/default`) && method === 'POST') {
        homeDefault = false;
        return Promise.resolve(jsonResponse(200, { profile: profile(officeId) }));
      }
      if (path.endsWith(`/customer/addresses/${officeId}`) && method === 'DELETE') {
        return Promise.resolve(jsonResponse(200, { success: true }));
      }
      if (path.endsWith('/customer/profile')) {
        return Promise.resolve(
          jsonResponse(200, { profile: profile(homeDefault ? homeId : officeId) }),
        );
      }
      if (path.endsWith('/customer/addresses')) {
        const addresses = [address(homeId, 'Home', homeDefault)];
        if (!(homeDefault === false && method === 'GET' && path.includes('archived'))) {
          addresses.push(address(officeId, 'Office', !homeDefault));
        }
        return Promise.resolve(jsonResponse(200, { addresses }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    await render(<AddressesPage />);
    await flush();

    expect(container.textContent).toContain('Home');
    expect(container.textContent).toContain('Office');
    expect(container.textContent).toContain('Default');

    const homeCard = [...container.querySelectorAll('li')].find((candidate) =>
      candidate.textContent?.includes('Home'),
    );
    expect(homeCard).toBeTruthy();
    await clickWithin(homeCard!, 'Edit');
    const recipientInput = [...container.querySelectorAll('input')].find(
      (candidate) => candidate.value === 'Abebe Bikila',
    );
    expect(recipientInput).toBeTruthy();
    await click(container, 'Cancel');

    const officeCard = [...container.querySelectorAll('li')].find((candidate) =>
      candidate.textContent?.includes('Office'),
    );
    expect(officeCard).toBeTruthy();
    await clickWithin(officeCard!, 'Set as default');
    await flush(5);
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith(`/customer/addresses/${officeId}/default`) &&
          (init as RequestInit)?.method === 'POST',
      ),
    ).toBe(true);

    const officeCardAfterDefault = [...container.querySelectorAll('li')].find((candidate) =>
      candidate.textContent?.includes('Office'),
    );
    expect(officeCardAfterDefault).toBeTruthy();
    await clickWithin(officeCardAfterDefault!, 'Archive');
    expect(container.textContent).toContain(
      'Existing orders keep their original delivery details.',
    );
    const officeConfirmCard = [...container.querySelectorAll('li')].find((candidate) =>
      candidate.textContent?.includes('Confirm archive'),
    );
    expect(officeConfirmCard).toBeTruthy();
    await clickWithin(officeConfirmCard!, 'Confirm archive');
    await flush(5);
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith(`/customer/addresses/${officeId}`) &&
          (init as RequestInit)?.method === 'DELETE',
      ),
    ).toBe(true);
  });
});
