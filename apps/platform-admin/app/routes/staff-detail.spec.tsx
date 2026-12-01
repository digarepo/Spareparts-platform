// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import { createAdminQueryClient } from '../lib/query/query-client';
import StaffDetailRoute from './staff-detail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
const payload = {
  staff: {
    id: '01M8JBT2VY64A0HG40AY1SN3NF',
    email: 'platform.admin@spareparts.local',
    displayName: 'Platform Admin',
    roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
    status: 'active',
    createdAt: '2026-11-20T10:20:30.000Z',
    lastLoginAt: '2026-11-29T10:20:30.000Z',
  },
  profile: {
    phone: '+251911223344',
    jobTitle: 'Platform administrator',
    updatedAt: '2026-11-29T10:20:30.000Z',
  },
  roles: [
    {
      role: { code: 'platform_admin', name: 'Platform administrator' },
      assignedAt: '2026-11-21T10:20:30.000Z',
      assignedBy: '01M8JBT2VY64A0HG40AY1SN3NF',
      reason: 'Local development integration seed',
    },
  ],
  availableRoles: [{ code: 'platform_auditor', name: 'Platform Auditor' }],
  accessEvents: [
    {
      eventType: 'login_success',
      success: true,
      occurredAt: '2026-11-29T10:20:30.000Z',
      failureReason: null,
    },
    {
      eventType: 'login_failure',
      success: false,
      occurredAt: '2026-11-28T10:20:30.000Z',
      failureReason: 'invalid_password',
    },
  ],
};

const accessEventsPayload = {
  events: [
    {
      id: 'clsk3j2x90000a1b2c3d4e5f6',
      eventType: 'login_success',
      success: true,
      occurredAt: '2026-11-29T10:20:30.000Z',
      failureReason: null,
      sessionId: '01M8P199F9M04ZEC0H4B3N9933',
      ipAddress: '203.0.113.10',
      userAgent: 'VitestBrowser/1.0',
    },
    {
      id: 'clsk3j2x90001a1b2c3d4e5f7',
      eventType: 'login_failure',
      success: false,
      occurredAt: '2026-11-28T10:20:30.000Z',
      failureReason: 'invalid_password',
      sessionId: null,
      ipAddress: null,
      userAgent: null,
    },
  ],
  pagination: { page: 1, pageSize: 10, total: 2, totalPages: 1 },
  filters: { eventTypes: ['login_failure', 'login_success'] },
};

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function renderRoute(
  responsePayload: unknown = payload,
  status = 200,
  permissions: readonly string[] = ['view:staff', 'act:staff'],
  accountId = 'account_1',
) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost:3003');
    if (url.pathname.endsWith('/access-events')) {
      return new Response(JSON.stringify(accessEventsPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(responsePayload), {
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
  await act(async () =>
    root.render(
      <PlatformAuthContext.Provider
        value={{
          state: {
            status: 'authenticated',
            user: {
              identityId: 'identity_1',
              accountId,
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
          <MemoryRouter initialEntries={['/staff/01M8JBT2VY64A0HG40AY1SN3NF']}>
            <Routes>
              <Route element={<StaffDetailRoute />} path="/staff/:staffId" />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </PlatformAuthContext.Provider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return { container, fetchMock };
}

describe('StaffDetailRoute', () => {
  it('renders staff posture, role assignment metadata, and bounded access history', async () => {
    const { container, fetchMock } = await renderRoute();

    expect(container.textContent).toContain('platform.admin@spareparts.local');
    expect(container.textContent).toContain('01M8JBT2VY64A0HG40AY1SN3NF');
    expect(container.textContent).toContain('Active');
    expect(container.textContent).toContain('Platform administrator');
    expect(container.textContent).toContain('Local development integration seed');
    expect(container.textContent).toContain('Assign role');
    expect(container.textContent).toContain('Remove role');
    expect(container.textContent).toContain('Access events');
    expect(container.textContent).toContain('Login Success');
    expect(container.textContent).toContain('Login Failure');
    expect(container.textContent).toContain('invalid_password');
    expect(container.textContent).toContain('203.0.113.10');
    expect(container.textContent).toContain('Showing 1 to 2 of 2');
    expect(container.textContent).toContain('Page 1 of 1');
    expect(container.querySelector('a[href="/audit/clsk3j2x90000a1b2c3d4e5f6"]')).not.toBeNull();
    expect(container.querySelector('time[datetime="2026-11-20T10:20:30.000Z"]')).not.toBeNull();
    const detailCall = fetchMock.mock.calls.find(
      ([input]) =>
        new URL(String(input), 'http://localhost:3003').pathname ===
        '/api/admin/staff/01M8JBT2VY64A0HG40AY1SN3NF',
    );
    expect(detailCall).toBeDefined();
    const eventsCall = fetchMock.mock.calls.find(
      ([input]) =>
        new URL(String(input), 'http://localhost:3003').pathname ===
        '/api/admin/staff/01M8JBT2VY64A0HG40AY1SN3NF/access-events',
    );
    expect(eventsCall).toBeDefined();
  });

  it('hides role and lifecycle governance actions without act:staff', async () => {
    const { container } = await renderRoute(payload, 200, ['view:staff']);

    expect(container.textContent).toContain('Role assignments');
    expect(container.textContent).not.toContain('Assign role');
    expect(container.textContent).not.toContain('Remove role');
    expect(container.textContent).not.toContain('Suspend staff account');
    expect(container.textContent).not.toContain('Reactivate staff account');
    expect(container.textContent).not.toContain('Revoke sessions');
  });

  it('offers bounded assist actions under act:support-tools without governance actions', async () => {
    const { container } = await renderRoute(payload, 200, [
      'view:staff',
      'act:support-tools',
    ]);

    expect(container.textContent).toContain('Revoke sessions');
    expect(container.textContent).toContain('Reset password');
    expect(container.textContent).toContain('Reset MFA');
    expect(container.textContent).not.toContain('Suspend staff account');
    expect(container.textContent).not.toContain('Reactivate staff account');
    expect(container.textContent).not.toContain('Assign role');
    expect(container.textContent).not.toContain('Remove role');
  });

  it('does not offer suspension for the signed-in staff account', async () => {
    const { container } = await renderRoute(
      payload,
      200,
      ['view:staff', 'act:staff'],
      '01M8JBT2VY64A0HG40AY1SN3NF',
    );

    expect(container.textContent).not.toContain('Suspend staff account');
    expect(container.textContent).toContain(
      'Your own staff account cannot be suspended from this surface.',
    );
  });

  it('requires a reason and returns the audit reference after suspending a staff account', async () => {
    const { container, fetchMock } = await renderRoute();
    const openButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Suspend staff account'),
    );
    expect(openButton).not.toBeUndefined();

    await act(async () => openButton?.click());
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    const confirmBeforeReason = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Suspend account',
    ) as HTMLButtonElement | undefined;
    expect(confirmBeforeReason?.disabled).toBe(true);

    const reason = document.body.querySelector<HTMLTextAreaElement>('#staff-status-reason');
    expect(reason).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeSetter?.call(reason, 'Access review for lifecycle verification');
      reason?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain('/admin/staff/01M8JBT2VY64A0HG40AY1SN3NF/status');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(
        JSON.stringify({
          status: 'suspended',
          reason: 'Access review for lifecycle verification',
        }),
      );
      return new Response(
        JSON.stringify({
          staff: {
            id: '01M8JBT2VY64A0HG40AY1SN3NF',
            email: 'platform.admin@spareparts.local',
    displayName: 'Platform Admin',
            roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
            status: 'suspended',
            createdAt: '2026-11-20T10:20:30.000Z',
            lastLoginAt: '2026-11-29T10:20:30.000Z',
          },
          audit: {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'suspend_staff_account',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-30T10:20:31.000Z',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });

    const confirmButton = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Suspend account',
    );
    expect(confirmButton).not.toBeUndefined();
    await act(async () => confirmButton?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(document.body.textContent).toContain('Staff suspended');
    expect(document.body.textContent).toContain('01K7E7M9Y2V0S8D6F4G3H2J1K0');
    expect(document.body.textContent).toContain('corr-123456');
  });

  it('requires typed confirmation and a reason before revoking sessions', async () => {
    const { container, fetchMock } = await renderRoute();
    const openButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Revoke sessions'),
    );
    expect(openButton).not.toBeUndefined();

    await act(async () => openButton?.click());
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    const revokeButton = () =>
      [...(dialog?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === 'Revoke sessions',
      ) as HTMLButtonElement | undefined;
    expect(revokeButton()?.disabled).toBe(true);

    const reason = document.body.querySelector<HTMLTextAreaElement>('#staff-revoke-reason');
    const typed = dialog?.querySelector<HTMLInputElement>(
      '[data-slot="governance-typed-confirmation"] input',
    );
    expect(reason).not.toBeNull();
    expect(typed).not.toBeNull();
    const textareaSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      textareaSetter?.call(reason, 'Revoking sessions during access review');
      reason?.dispatchEvent(new Event('input', { bubbles: true }));
      inputSetter?.call(typed, 'platform.admin@spareparts.local');
      typed?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(revokeButton()?.disabled).toBe(false);

    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain('/admin/staff/01M8JBT2VY64A0HG40AY1SN3NF/sessions/revoke');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(JSON.stringify({ reason: 'Revoking sessions during access review' }));
      return new Response(
        JSON.stringify({
          revokedSessionCount: 2,
          audit: {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'revoke_staff_sessions',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-30T10:20:31.000Z',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });

    await act(async () => revokeButton()?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(document.body.textContent).toContain('Sessions revoked');
    expect(document.body.textContent).toContain('2 active platform sessions');
    expect(document.body.textContent).toContain('01K7E7M9Y2V0S8D6F4G3H2J1K0');
  });

  it('requires a reason and returns the audit reference after removing a role', async () => {
    const { container, fetchMock } = await renderRoute();
    const openButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Remove role'),
    );
    expect(openButton).not.toBeUndefined();

    await act(async () => openButton?.click());
    const reason = document.body.querySelector<HTMLTextAreaElement>('#staff-role-reason');
    expect(reason).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeSetter?.call(reason, 'Access review completed');
      reason?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain('/admin/staff/01M8JBT2VY64A0HG40AY1SN3NF/roles');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(
        JSON.stringify({
          action: 'remove',
          roleCode: 'platform_admin',
          reason: 'Access review completed',
        }),
      );
      return new Response(
        JSON.stringify({
          roles: [],
          audit: {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'revoke_staff_role',
            roleCode: 'platform_admin',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-29T10:20:31.000Z',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });

    const dialog = document.body.querySelector('[role="alertdialog"]');
    const confirmButton = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Remove role',
    );
    expect(confirmButton).not.toBeUndefined();
    await act(async () => confirmButton?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(document.body.textContent).toContain('Role removed');
    expect(document.body.textContent).toContain('01K7E7M9Y2V0S8D6F4G3H2J1K0');
    expect(document.body.textContent).toContain('corr-123456');
  });
});
