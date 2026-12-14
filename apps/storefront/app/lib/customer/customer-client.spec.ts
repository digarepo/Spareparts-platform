// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { clearCustomerSessionState, noteCustomerSession } from '../auth/session-storage';
import {
  archiveCustomerAddress,
  createCustomerAddress,
  fetchCustomerProfile,
  setCustomerDefaultAddress,
  updateCustomerAddress,
  upsertCustomerProfile,
} from './customer-client';

const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const addressId = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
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

function address(overrides: Record<string, unknown> = {}) {
  return {
    id: addressId,
    label: 'Home',
    recipientName: 'Abebe Bikila',
    recipientPhone: '+251911223344',
    country: 'ET',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    subCity: 'Bole',
    woreda: '03',
    street: 'Bole Road',
    deliveryNotes: 'Call on arrival',
    isDefault: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function lastInit(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
}

describe('customer profile and address client', () => {
  afterEach(() => {
    clearCustomerSessionState();
    vi.unstubAllGlobals();
  });

  it('reads the profile through credentialed cookie transport without bearer headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { profile: profile() }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchCustomerProfile();

    expect(result.profile?.phone).toBe('+251911223344');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://localhost:3000/customer/profile');
    const init = lastInit(fetchMock);
    const headers = init.headers as Record<string, string>;
    expect(init.credentials).toBe('include');
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-actor-kind']).toBe('customer');
  });

  it('canonicalizes profile phone input and echoes the CSRF token on mutation', async () => {
    noteCustomerSession({ accessTokenExpiresAtMs: Date.now() + 60_000, csrfToken: 'csrf-test' });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { profile: profile() }));
    vi.stubGlobal('fetch', fetchMock);

    await upsertCustomerProfile({ displayName: 'Abebe Bikila', phone: '0911 223 344' });

    const init = lastInit(fetchMock);
    const headers = init.headers as Record<string, string>;
    expect(init.method).toBe('PUT');
    expect(init.credentials).toBe('include');
    expect(headers['x-csrf-token']).toBe('csrf-test');
    expect(JSON.parse(String(init.body))).toEqual({
      displayName: 'Abebe Bikila',
      phone: '+251911223344',
    });
  });

  it('creates and updates saved addresses with canonical phone values', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(201, { address: address() }))
      .mockResolvedValueOnce(jsonResponse(200, { address: address({ city: 'Adama' }) }));
    vi.stubGlobal('fetch', fetchMock);

    const input = {
      label: 'Home',
      recipientName: 'Abebe Bikila',
      recipientPhone: '0911223344',
      country: 'ET',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      subCity: 'Bole',
      woreda: '03',
      street: 'Bole Road',
      deliveryNotes: 'Call on arrival',
    };
    await createCustomerAddress(input);
    await updateCustomerAddress(addressId, { city: 'Adama', recipientPhone: '0711223344' });

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('http://localhost:3000/customer/addresses');
    expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toMatchObject({
      recipientPhone: '+251911223344',
      country: 'ET',
    });
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      `http://localhost:3000/customer/addresses/${addressId}`,
    );
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('PATCH');
    expect(JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body))).toEqual({
      city: 'Adama',
      recipientPhone: '+251711223344',
    });
  });

  it('uses explicit default and archive endpoints with validated response envelopes', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { profile: profile(addressId) }))
      .mockResolvedValueOnce(jsonResponse(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);

    const defaulted = await setCustomerDefaultAddress(addressId);
    const archived = await archiveCustomerAddress(addressId);

    expect(defaulted.profile?.defaultAddressId).toBe(addressId);
    expect(archived.success).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `http://localhost:3000/customer/addresses/${addressId}/default`,
    );
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe('POST');
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      `http://localhost:3000/customer/addresses/${addressId}`,
    );
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('DELETE');
  });
});
