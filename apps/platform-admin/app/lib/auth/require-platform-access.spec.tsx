// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setAdminTelemetryReporter, type AdminTelemetryEvent } from '../telemetry';
import { PlatformAuthContext } from './platform-auth-context';
import { RequirePlatformAccess } from './require-platform-access';
import type { AdminAuthState } from './types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

function renderWithAuth(state: AdminAuthState, route: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(
      <MemoryRouter initialEntries={[route]}>
        <PlatformAuthContext.Provider
          value={{
            state,
            refreshAuth: vi.fn(async () => undefined),
            clearLocalSession: vi.fn(),
          }}
        >
          <RequirePlatformAccess requirement={{ action: 'view', resource: 'tenants' }}>
            <span>privileged content</span>
          </RequirePlatformAccess>
        </PlatformAuthContext.Provider>
      </MemoryRouter>,
    );
  });

  return { container, root };
}

describe('RequirePlatformAccess telemetry', () => {
  it('logs forbidden access using only route, permission identifier, and feature identifiers', async () => {
    const events: AdminTelemetryEvent[] = [];
    const restoreReporter = setAdminTelemetryReporter((event) => events.push(event));
    const { root } = renderWithAuth(
      {
        status: 'authenticated',
        user: {
          identityId: 'sensitive-identity-id',
          accountId: 'sensitive-account-id',
          scope: 'platform',
          roles: ['sensitive-role-name'],
          permissions: [],
        },
      },
      '/tenants/cm952wx9x0000abcd1234abcd?filter=sensitive-query',
    );

    try {
      await act(async () => {
        await Promise.resolve();
      });

      expect(events).toHaveLength(1);
      expect(events[0]).toEqual({
        feature: 'platform-access',
        action: 'route-access-forbidden-missing-permission',
        route: '/tenants/:id',
        permissionId: 'view:tenants',
      });
      expect(JSON.stringify(events[0])).not.toContain('sensitive-identity-id');
      expect(JSON.stringify(events[0])).not.toContain('sensitive-account-id');
      expect(JSON.stringify(events[0])).not.toContain('sensitive-role-name');
      expect(JSON.stringify(events[0])).not.toContain('sensitive-query');
    } finally {
      restoreReporter();
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('does not log successful permission checks as noise', async () => {
    const events: AdminTelemetryEvent[] = [];
    const restoreReporter = setAdminTelemetryReporter((event) => events.push(event));
    const { container, root } = renderWithAuth(
      {
        status: 'authenticated',
        user: {
          identityId: 'identity-1',
          accountId: 'account-1',
          scope: 'platform',
          roles: [],
          permissions: ['view:tenants'],
        },
      },
      '/tenants',
    );

    try {
      await act(async () => {
        await Promise.resolve();
      });

      expect(container.textContent).toContain('privileged content');
      expect(events).toEqual([]);
    } finally {
      restoreReporter();
      await act(async () => {
        root.unmount();
      });
    }
  });
});

describe('development auth preview entry point', () => {
  it('shows an explicit mock-access action in development and stores only the preview sentinel when chosen', async () => {
    window.sessionStorage.clear();
    const refreshAuth = vi.fn(async () => undefined);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/tenants']}>
          <PlatformAuthContext.Provider
            value={{
              state: { status: 'unauthenticated' },
              refreshAuth,
              clearLocalSession: vi.fn(),
            }}
          >
            <RequirePlatformAccess requirement={{ action: 'view', resource: 'tenants' }}>
              <span>privileged content</span>
            </RequirePlatformAccess>
          </PlatformAuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const button = Array.from(container.querySelectorAll('button')).find((candidate) =>
      candidate.textContent?.includes('Preview UI with mock access'),
    );
    expect(button).toBeDefined();
    expect(container.textContent).not.toContain('privileged content');

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(window.sessionStorage.getItem('pa.accessToken')).toBe('dev-preview-platform-access');
    expect(refreshAuth).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});
