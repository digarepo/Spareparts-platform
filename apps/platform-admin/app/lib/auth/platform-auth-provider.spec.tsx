// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '../api';
import { AdminQueryProvider, adminQueryKeys, getAdminQueryClient } from '../query';
import { PlatformAuthProvider } from './platform-auth-provider';
import { usePlatformAuth } from './platform-auth-context';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  fetchMock.mockReset();
  document.body.innerHTML = '';
  getAdminQueryClient().clear();
  window.sessionStorage.clear();
});

function AuthStatusProbe() {
  const { state } = usePlatformAuth();
  return <span>{state.status}</span>;
}

describe('PlatformAuthProvider cache safety', () => {
  it('clears privileged cached query data when auth resolves as unauthenticated', async () => {
    const client = getAdminQueryClient();
    const queryKey = [...adminQueryKeys.tenants(), 'auth-loss-cache-test'] as const;
    client.setQueryData(queryKey, { privileged: true });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <AdminQueryProvider>
          <PlatformAuthProvider>
            <AuthStatusProbe />
          </PlatformAuthProvider>
        </AdminQueryProvider>,
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toBe('unauthenticated');
    expect(client.getQueryData(queryKey)).toBeUndefined();

    await act(async () => {
      root.unmount();
    });
  });

  it('clears cached privileged data and local auth when any authenticated API request becomes unauthorized', async () => {
    window.sessionStorage.setItem('pa.accessToken', 'expired-token');
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        valid: true,
        user: {
          identityId: 'identity-1',
          accountId: 'account-1',
          scope: 'platform',
          roles: ['platform-admin'],
          permissions: ['view:tenants'],
        },
      }),
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <AdminQueryProvider>
          <PlatformAuthProvider>
            <AuthStatusProbe />
          </PlatformAuthProvider>
        </AdminQueryProvider>,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toBe('authenticated');

    const client = getAdminQueryClient();
    const queryKey = [...adminQueryKeys.tenants(), 'unauthorized-response-cache-test'] as const;
    client.setQueryData(queryKey, { privileged: true });
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'expired' }, 401));

    await act(async () => {
      await expect(
        apiClient.get('/tenants', { auth: 'required', schema: z.unknown() }),
      ).rejects.toMatchObject({ status: 401 });
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toBe('unauthenticated');
    expect(client.getQueryData(queryKey)).toBeUndefined();
    expect(window.sessionStorage.getItem('pa.accessToken')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});
