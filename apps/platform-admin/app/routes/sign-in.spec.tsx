// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import type { AdminAuthState } from '../lib/auth/types';
import SignInRoute from './sign-in';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
});

async function renderRoute(state: AdminAuthState, entry = '/sign-in') {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <PlatformAuthContext.Provider
          value={{
            state,
            refreshAuth: vi.fn(async () => undefined),
            clearLocalSession: vi.fn(),
          }}
        >
          <Routes>
            <Route element={<SignInRoute />} path="/sign-in" />
            <Route path="/staff" element={<div>staff route</div>} />
            <Route path="/" element={<div>admin home</div>} />
          </Routes>
        </PlatformAuthContext.Provider>
      </MemoryRouter>,
    );
  });

  return { container };
}

describe('SignInRoute', () => {
  it('renders the centered staff sign-in card without administrative shell chrome', async () => {
    const { container } = await renderRoute({ status: 'unauthenticated' });

    expect(container.textContent).toContain('Platform administration');
    expect(container.textContent).toContain('Sign in');
    expect(container.textContent).toContain('Authenticate with a platform staff account');
    expect(container.querySelector('input[name="email"]')).not.toBeNull();
    expect(container.querySelector('input[name="password"]')).not.toBeNull();
    expect(container.querySelector('nav, aside')).toBeNull();
  });

  it('redirects authenticated platform staff to the requested return path', async () => {
    const state: AdminAuthState = {
      status: 'authenticated',
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'platform',
        roles: [],
        permissions: ['view:staff'],
      },
    };
    const { container } = await renderRoute(
      state,
      `/sign-in?returnTo=${encodeURIComponent('/staff')}`,
    );

    expect(container.textContent).toContain('staff route');
    expect(container.querySelector('input[name="email"]')).toBeNull();
  });

  it('falls back to the admin index for unsafe return paths', async () => {
    const state: AdminAuthState = {
      status: 'authenticated',
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'platform',
        roles: [],
        permissions: [],
      },
    };
    const { container } = await renderRoute(
      state,
      `/sign-in?returnTo=${encodeURIComponent('//evil.example')}`,
    );

    expect(container.textContent).toContain('admin home');
  });

  it('stores only the preview sentinel when the development mock action is chosen', async () => {
    window.sessionStorage.clear();
    const refreshAuth = vi.fn(async () => undefined);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/sign-in']}>
          <PlatformAuthContext.Provider
            value={{
              state: { status: 'unauthenticated' },
              refreshAuth,
              clearLocalSession: vi.fn(),
            }}
          >
            <Routes>
              <Route element={<SignInRoute />} path="/sign-in" />
            </Routes>
          </PlatformAuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const button = Array.from(container.querySelectorAll('button')).find((candidate) =>
      candidate.textContent?.includes('Preview UI with mock access'),
    );
    expect(button).toBeDefined();

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(window.sessionStorage.getItem('pa.accessToken')).toBe('dev-preview-platform-access');
    expect(refreshAuth).toHaveBeenCalledTimes(1);
  });
});
