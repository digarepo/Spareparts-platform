// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdminQueryClient } from '../lib/query/query-client';
import { PlatformAuthContext } from '../lib/auth';
import FitmentRoute from './fitment';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

const vehiclesPayload = {
  vehicles: [
    {
      id: '01HXYKJ2R5E4X2Y3Z4A5B6C7D1',
      make: 'Toyota',
      model: 'Corolla',
      generation: 'E140',
      yearStart: 2000,
      yearEnd: 2007,
      marketVariant: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: '01HXYKJ2R5E4X2Y3Z4A5B6C7D2',
      make: 'Toyota',
      model: 'Hilux',
      generation: '',
      yearStart: 2005,
      yearEnd: 2015,
      marketVariant: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  total: 2,
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function renderRoute(responsePayload: unknown = vehiclesPayload, status = 200) {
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
              roles: ['platform_operations'],
              permissions: ['view:fitment-reference', 'act:fitment-reference'],
            },
          },
          refreshAuth: vi.fn(async () => undefined),
          clearLocalSession: vi.fn(),
        }}
      >
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/fitment']}>
            <Routes>
              <Route element={<FitmentRoute />} path="/fitment" />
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

describe('FitmentRoute', () => {
  it('renders vehicle definitions with years and creation actions', async () => {
    const { container } = await renderRoute();
    const text = container.textContent ?? '';
    expect(text).toContain('Corolla');
    expect(text).toContain('Hilux');
    expect(text).toContain('2000 to 2007');
    expect(text).toContain('New vehicle definition');
    expect(text).toContain('Refine');
  });

  it('shows the empty-reference state with creation prompt when no definitions exist', async () => {
    const { container } = await renderRoute({ vehicles: [], total: 0 });
    const text = container.textContent ?? '';
    expect(text).toContain('No vehicle definitions exist');
    expect(text).toContain('shared vehicle reference is empty');
  });

  it('shows the no-match state when filters yield nothing', async () => {
    const { container } = await renderRoute({ vehicles: [], total: 0 });
    const makeInput = container.querySelector('#fitment-filter-make') as HTMLInputElement;
    expect(makeInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(makeInput, 'Nissan');
      makeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = makeInput.closest('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const text = container.textContent ?? '';
    expect(text).toContain('No matching vehicle definitions');
  });

  it('shows an honest error state when the request fails', async () => {
    const { container } = await renderRoute({ message: 'failure' }, 500);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const text = container.textContent ?? '';
    expect(text).not.toContain('Corolla');
    expect(text.length).toBeGreaterThan(0);
  });
});
