// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import { createAdminQueryClient } from '../lib/query/query-client';
import TenantDetailRoute from './tenant-detail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
const payload = {
  tenant: {
    id: 'tenant_1',
    name: 'Acme Parts',
    status: 'suspended',
    createdAt: '2026-11-20T10:20:30.000Z',
    updatedAt: '2026-11-21T10:20:30.000Z',
  },
  governance: {
    flags: [
      {
        code: 'compliance_review',
        note: 'Compliance verification is underway',
        createdAt: '2026-11-21T10:20:30.000Z',
      },
    ],
    recentEvents: [
      {
        id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
        action: 'add_tenant_flag',
        flag: 'compliance_review',
        reason: 'Compliance verification is underway',
        correlationId: 'corr-123456',
        occurredAt: '2026-11-21T10:20:31.000Z',
      },
    ],
  },
  compliance: {
    legalName: 'Acme Parts Trading PLC',
    businessForm: 'private_limited_company',
    tinNumber: '0012345678',
    commercialRegistrationNumber: 'CR-AA-2015-04812',
    businessLicenseNumber: 'BL-AA-2026-11843',
    licenseRenewedUntil: '2026-07-07',
    verificationStatus: 'unverified',
  },
  stats: {
    products: 8,
    publishedProducts: 5,
    orders: 20,
    payments: 18,
    memberships: 3,
    searchConfigurations: 2,
  },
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
  permissions: readonly string[] = ['view:tenants', 'act:tenants'],
) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(responsePayload), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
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
          <MemoryRouter initialEntries={['/tenants/tenant_1']}>
            <Routes>
              <Route element={<TenantDetailRoute />} path="/tenants/:tenantId" />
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

describe('TenantDetailRoute', () => {
  it('renders redacted metadata, governance posture, aggregate stats, and audit navigation', async () => {
    const { container, fetchMock } = await renderRoute();
    expect(container.textContent).toContain('Acme Parts');
    expect(container.textContent).toContain('tenant_1');
    expect(container.textContent).toContain('Suspended');
    expect(container.textContent).toContain('Compliance Review');
    expect(container.textContent).toContain('Compliance verification is underway');
    expect(container.textContent).toContain('Add governance flag');
    expect(container.textContent).toContain('Governance history');
    expect(container.textContent).toContain('Add Tenant Flag');
    expect(container.querySelector('a[href="/audit/01K7E7M9Y2V0S8D6F4G3H2J1K0"]')).not.toBeNull();
    expect(
      container.querySelector('button[aria-label="Remove Compliance Review flag"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('Products');
    expect(container.textContent).toContain('Aggregate operational stats');
    expect(container.textContent).toContain('Open filtered audit explorer');
    expect(container.querySelector('a[href="/audit?tenant_id=tenant_1"]')).not.toBeNull();
    expect(container.textContent).toContain('Tenants');
    expect(container.textContent).toContain('Tenant detail');
    expect(container.textContent).not.toContain('customer@example.com');
    expect(container.querySelector('time[datetime="2026-11-20T10:20:30.000Z"]')).not.toBeNull();
    expect(container.textContent).toContain('Reinstate tenant');
    const [input] = fetchMock.mock.calls[0] as [string];
    expect(new URL(input, 'http://localhost:3003').pathname).toBe('/api/admin/tenants/tenant_1');
  });

  it('hides tenant governance actions without act:tenants', async () => {
    const { container } = await renderRoute(payload, 200, ['view:tenants']);

    expect(container.textContent).toContain('Governance posture');
    expect(container.textContent).not.toContain('Reinstate tenant');
    expect(container.textContent).not.toContain('Suspend tenant');
    expect(container.textContent).not.toContain('Add governance flag');
    expect(
      container.querySelector('button[aria-label="Remove Compliance Review flag"]'),
    ).toBeNull();
  });

  it('requires a reason and returns the audit reference after reinstatement', async () => {
    const { container, fetchMock } = await renderRoute();
    const openButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Reinstate tenant'),
    );
    expect(openButton).not.toBeUndefined();

    await act(async () => openButton?.click());
    const reason = document.body.querySelector<HTMLTextAreaElement>('#tenant-governance-reason');
    expect(reason).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeSetter?.call(reason, 'Reinstatement verified');
      reason?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain('/admin/tenants/tenant_1/status');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(
        JSON.stringify({ status: 'active', reason: 'Reinstatement verified' }),
      );
      return new Response(
        JSON.stringify({
          tenant: {
            ...payload.tenant,
            status: 'active',
            updatedAt: '2026-11-22T10:20:30.000Z',
          },
          audit: {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'reinstate_tenant',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-22T10:20:31.000Z',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });

    const dialog = document.body.querySelector('[role="alertdialog"]');
    const confirmButton = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Reinstate tenant',
    );
    expect(confirmButton).not.toBeUndefined();
    await act(async () => confirmButton?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(document.body.textContent).toContain('Tenant reinstated');
    expect(document.body.textContent).toContain('01K7E7M9Y2V0S8D6F4G3H2J1K0');
    expect(document.body.textContent).toContain('corr-123456');
  });

  it('requires a reason and returns the audit reference after removing a governance flag', async () => {
    const { container, fetchMock } = await renderRoute();
    const openButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Compliance Review flag"]',
    );
    expect(openButton).not.toBeNull();

    await act(async () => openButton?.click());
    const reason = document.body.querySelector<HTMLTextAreaElement>(
      '#tenant-governance-flag-reason',
    );
    expect(reason).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeSetter?.call(reason, 'Compliance review completed');
      reason?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain('/admin/tenants/tenant_1/flags');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(
        JSON.stringify({
          action: 'remove',
          flag: 'compliance_review',
          reason: 'Compliance review completed',
        }),
      );
      return new Response(
        JSON.stringify({
          governance: { flags: [] },
          audit: {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'remove_tenant_flag',
            flag: 'compliance_review',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-22T10:20:31.000Z',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });

    const dialog = document.body.querySelector('[role="alertdialog"]');
    const confirmButton = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Remove flag',
    );
    expect(confirmButton).not.toBeUndefined();
    await act(async () => confirmButton?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(document.body.textContent).toContain('Governance flag removed');
    expect(document.body.textContent).toContain('01K7E7M9Y2V0S8D6F4G3H2J1K0');
    expect(document.body.textContent).toContain('corr-123456');
  });

  it('shows an explicit partial-data banner without converting unavailable counts to zero', async () => {
    const partialPayload = {
      ...payload,
      stats: { ...payload.stats, orders: null, payments: null },
    };
    const { container } = await renderRoute(partialPayload);

    expect(container.textContent).toContain('Some aggregate stats are unavailable');
    expect(container.textContent).toContain('never replaced with zero or guessed values');
    const cards = [...container.querySelectorAll('.rounded-xl.border.bg-card')];
    const ordersCard = cards.find((card) => card.textContent?.includes('Orders'));
    const paymentsCard = cards.find((card) => card.textContent?.includes('Payments'));
    expect(ordersCard?.textContent).toContain('Unavailable');
    expect(paymentsCard?.textContent).toContain('Unavailable');
    expect(ordersCard?.textContent).not.toContain('0');
    expect(paymentsCard?.textContent).not.toContain('0');
  });

  it('uses all-unavailable copy when no aggregate counts are reported', async () => {
    const unavailablePayload = {
      ...payload,
      stats: {
        products: null,
        publishedProducts: null,
        orders: null,
        payments: null,
        memberships: null,
        searchConfigurations: null,
      },
    };
    const { container } = await renderRoute(unavailablePayload);

    expect(container.textContent).toContain('Aggregate stats are unavailable');
    expect(container.textContent).toContain('Counts are not currently reported for this tenant');
    expect(container.textContent).not.toContain('Available counts are shown as reported');
  });

  it('renders a safe not-found state without fabricating tenant detail', async () => {
    const { container } = await renderRoute({ message: 'Tenant not found' }, 404);

    expect(container.textContent).toContain('Tenant detail unavailable');
    expect(container.textContent).toContain('Page not found');
    expect(container.textContent).not.toContain('Aggregate operational stats');
  });
});
