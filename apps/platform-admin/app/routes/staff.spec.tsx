// @vitest-environment jsdom

import { formatDateTime } from '../lib/format';

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import { createAdminQueryClient } from '../lib/query/query-client';
import StaffRoute, { clientLoader } from './staff';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const staffPayload = {
  staff: [
    {
      id: '01M8JBT2VY64A0HG40AY1SN3NF',
      email: 'platform.admin@spareparts.local',
      displayName: 'Platform Admin',
      roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
      status: 'active',
      createdAt: '2026-11-20T10:20:30.000Z',
      lastLoginAt: '2026-11-29T10:20:30.000Z',
    },
  ],
  pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 },
  filters: {
    roles: [
      { code: 'platform_admin', name: 'Platform administrator' },
      { code: 'platform_auditor', name: 'Platform Auditor' },
    ],
    statuses: ['active', 'suspended', 'closed'],
  },
};

const invitePayload = {
  staff: {
    id: '01M8P192GT8Q9VYCGXPSRP0GDP',
    email: 'invited.staff@spareparts-platform.test',
    displayName: null,
    roles: [{ code: 'platform_auditor', name: 'Platform Auditor' }],
    status: 'active',
    createdAt: '2026-11-30T10:51:13.307Z',
    lastLoginAt: null,
  },
  inviteToken: 'invite-token-32chars-0000000000000000000000',
  inviteExpiresAt: '2026-12-07T10:51:13.313Z',
  inviteEmailQueued: true,
  audit: {
    id: '01M8P192H0A6P7WBPJY89GMQS7',
    action: 'invite_staff_account',
    correlationId: '83936dce-7c1c-4455-bfd2-eb955af59c1d',
    occurredAt: '2026-11-30T10:51:13.313Z',
  },
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function renderRoute(initialEntry: string, permissions: readonly string[] = ['view:staff']) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi
    .fn()
    .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost:3003');
      if (init?.method === 'POST' && url.pathname === '/api/admin/staff') {
        return new Response(JSON.stringify(invitePayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(staffPayload), {
        status: 200,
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
      <PlatformAuthContext.Provider
        value={{
          state: {
            status: 'authenticated',
            user: {
              identityId: 'identity_1',
              accountId: 'account_1',
              scope: 'platform',
              roles: ['platform_admin'],
              permissions,
            },
          },
          refreshAuth: vi.fn(async () => undefined),
          clearLocalSession: vi.fn(),
        }}
      >
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route element={<StaffRoute />} path="/staff" />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </PlatformAuthContext.Provider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  return { container, fetchMock };
}

describe('StaffRoute', () => {
  it('loads the URL-filtered read-only staff list through the platform API contract', async () => {
    const { container, fetchMock } = await renderRoute(
      '/staff?q=platform.admin&role=platform_admin&status=active&page=2&page_size=20',
    );

    expect(container.textContent).toContain('Platform staff');
    expect(container.textContent).toContain('Manage your team’s access and account status.');
    expect(container.textContent).toContain('platform.admin@spareparts.local');
    expect(container.textContent).toContain('01M8JBT2VY64A0HG40AY1SN3NF');
    expect(container.textContent).toContain('Platform administrator');
    expect(container.textContent).toContain('Active');
    expect(
      [...container.querySelectorAll('time')].some(
        (time) => time.title === formatDateTime('2026-11-29T10:20:30Z'),
      ),
    ).toBe(true);
    expect(container.textContent).not.toContain('password');
    expect(container.textContent).not.toContain('token');

    expect(fetchMock).toHaveBeenCalled();
    const [input, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(input, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/admin/staff');
    expect(url.searchParams.get('q')).toBe('platform.admin');
    expect(url.searchParams.get('role')).toBe('platform_admin');
    expect(url.searchParams.get('status')).toBe('active');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('page_size')).toBe('20');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-platform-token',
    );
  });

  it('prefetches the URL-owned staff query without returning privileged loader data', async () => {
    window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify(staffPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await clientLoader({
      request: new Request(
        'http://localhost/staff?q=prefetch-probe&role=platform_admin&page=2&page_size=20',
      ),
    } as Parameters<typeof clientLoader>[0]);

    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalled();
    const [input] = fetchMock.mock.calls[0] as [string];
    const url = new URL(input, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/admin/staff');
    expect(url.searchParams.get('q')).toBe('prefetch-probe');
    expect(url.searchParams.get('role')).toBe('platform_admin');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('page_size')).toBe('20');
  });

  it('hides the invite action without act:staff', async () => {
    const { container } = await renderRoute('/staff');

    expect(container.textContent).toContain('Platform staff');
    expect(container.textContent).not.toContain('Invite staff');
  });

  it('invites staff through the governance dialog and reveals the invitation link', async () => {
    const { container, fetchMock } = await renderRoute('/staff', ['view:staff', 'act:staff']);

    const inviteButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Invite staff'),
    );
    expect(inviteButton).toBeDefined();

    await act(async () => inviteButton!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();

    const confirmButton = [...dialog!.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Invite staff'),
    ) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);

    const emailInput = dialog!.querySelector('#staff-invite-email') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(emailInput, 'invited.staff@spareparts-platform.test');
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const roleCheckbox = [...dialog!.querySelectorAll('[role="checkbox"]')].find((input) =>
      input.closest('label')?.textContent?.includes('Platform Auditor'),
    ) as HTMLButtonElement;
    expect(roleCheckbox.dataset.slot).toBe('checkbox');
    await act(async () => roleCheckbox.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    const reasonInput = dialog!.querySelector('#staff-invite-reason') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(reasonInput, 'Browser-spec invite flow verification');
      reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(confirmButton.disabled).toBe(false);
    await act(async () => confirmButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    const postCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        new URL(String(input), 'http://localhost:3003').pathname === '/api/admin/staff' &&
        (init as RequestInit | undefined)?.method === 'POST',
    ) as [string, RequestInit] | undefined;
    expect(postCall).toBeDefined();
    expect(JSON.parse(String(postCall![1].body))).toEqual({
      email: 'invited.staff@spareparts-platform.test',
      roleCodes: ['platform_auditor'],
      reason: 'Browser-spec invite flow verification',
    });

    const linkInput = document.body.querySelector(
      '#staff-invite-accept-link',
    ) as HTMLInputElement | null;
    expect(linkInput?.value).toBe(
      'http://localhost:3000/invite/accept?token=invite-token-32chars-0000000000000000000000',
    );
    expect(document.body.textContent).toContain('01M8P192H0A6P7WBPJY89GMQS7');
  });
});
