// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '../lib/query/query-client';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import ProfileRoute from './profile';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

const profile = {
  profile: {
    accountId: '01J5K0A8N0F3Q6T9X2M4P7R8VE',
    email: 'admin@spareparts.et',
    firstName: 'Abebe',
    middleName: 'Bekele',
    lastName: 'Chala',
    phone: '+251911223344',
    jobTitle: 'Administrator',
    displayName: 'Abebe Bekele Chala',
    roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
    lastLoginAt: '2026-11-30T08:00:00.000Z',
    mfa: { enabled: false, confirmedAt: null, recoveryCodesRemaining: 0 },
    updatedAt: '2026-11-30T08:30:00.000Z',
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

async function render(permissions: string[], options: { status?: number } = {}) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(profile), {
        status: options.status ?? 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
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
          <MemoryRouter initialEntries={['/profile']}>
            <ProfileRoute />
          </MemoryRouter>
        </PlatformAuthContext.Provider>
      </QueryClientProvider>,
    );
  });
  await settleQueries(client);
  return { container, fetchMock, client };
}

describe('ProfileRoute', () => {
  it('renders the profile with roles and read-only account details', async () => {
    const { container } = await render(['view:profile', 'act:profile']);
    expect(container.textContent).toContain('Your profile');
    const firstName = container.querySelector<HTMLInputElement>('#profile-first-name');
    expect(firstName?.value).toBe('Abebe');
    expect(container.querySelector<HTMLInputElement>('#profile-phone')?.value).toBe(
      '+251911223344',
    );
    expect(container.textContent).toContain('Platform administrator');
    expect(container.textContent).toContain('01J5K0A8N0F3Q6T9X2M4P7R8VE');
  });

  it('shows read-only fields and no save control without act permission', async () => {
    const { container } = await render(['view:profile']);
    const input = container.querySelector<HTMLInputElement>('#profile-first-name');
    expect(input?.disabled).toBe(true);
    expect(container.textContent).not.toContain('Save profile');
  });

  it('rejects an invalid phone format client-side', async () => {
    const { container, fetchMock } = await render(['view:profile', 'act:profile']);
    const phone = container.querySelector<HTMLInputElement>('#profile-phone');
    expect(phone).toBeTruthy();
    await act(async () => {
      if (!phone) return;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(phone, 'abc');
      phone.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = container.querySelector('form');
    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('Ethiopian mobile number');
    const patched = fetchMock.mock.calls.filter(([url, init]) => {
      const method = (init as RequestInit | undefined)?.method;
      return String(url).includes('/admin/profile') && method === 'PATCH';
    });
    expect(patched.length).toBe(0);
  });

  it('shows the error state when loading fails', async () => {
    const { container } = await render(['view:profile'], { status: 403 });
    expect(container.textContent).toContain('Access not permitted');
  });
});
