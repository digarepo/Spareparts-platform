// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import axeCore from 'axe-core';

import { RelatedItemsSection } from '../features/catalog/components/related-items';
import { SearchPage } from '../features/catalog/pages/search-page';
import { CustomerSignInForm } from '../features/account/components/customer-sign-in-form';
import { CustomerSignUpForm } from '../features/account/components/customer-sign-up-form';
import { VehicleSelectionProvider } from '../features/fitment/vehicle-selection-provider';
import { CustomerProvider } from '../lib/auth/customer-context';
import HelpRoute from '../routes/help';
import PoliciesRoute from '../routes/policies';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Automated accessibility regression coverage.
 *
 * @remarks Static review can miss violations that only exist in composed
 * output, so key customer surfaces run through axe in every test run. New
 * violations fail the suite rather than accumulating silently.
 */
describe('storefront accessibility', () => {
  function render(ui: React.ReactElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>{ui}</MemoryRouter>
        </QueryClientProvider>,
      );
    });
    return { container, root };
  }

  it('help page has no detectable axe violations', async () => {
    const { container } = render(<HelpRoute />);
    // Asserting the array directly prints full violation detail on failure.
    expect((await axeCore.run(container)).violations).toEqual([]);
  });

  it('policies page has no detectable axe violations', async () => {
    const { container } = render(<PoliciesRoute />);
    // Asserting the array directly prints full violation detail on failure.
    expect((await axeCore.run(container)).violations).toEqual([]);
  });

  it('related items markup has no detectable axe violations once rendered', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            products: [
              {
                id: 'p-1',
                tenantId: 't-1',
                name: 'Brake discs',
                slug: 'brake-discs',
                status: 'published',
                taxonomyIds: ['tax-1'],
                variants: [{ id: 'v-1', productId: 'p-1', sku: 'S', name: 'Std', price: 100 }],
              },
            ],
            pagination: { page: 0, limit: 5, total: 1, totalPages: 1 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const { container } = render(
      <RelatedItemsSection taxonomyId="tax-1" heading="More in Braking" />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // Asserting the array directly prints full violation detail on failure.
    expect((await axeCore.run(container)).violations).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('customer sign-in form has no detectable axe violations', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(401, {})));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <CustomerProvider>
            <MemoryRouter>
              <CustomerSignInForm next="/account" />
            </MemoryRouter>
          </CustomerProvider>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect((await axeCore.run(container)).violations).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('customer sign-up form has no detectable axe violations', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(401, {})));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <CustomerProvider>
            <MemoryRouter>
              <CustomerSignUpForm next="/account" />
            </MemoryRouter>
          </CustomerProvider>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect((await axeCore.run(container)).violations).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('search results page has no detectable axe violations once hydrated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: unknown) => {
        const url = new URL(String(input));
        if (url.pathname === '/search/products') {
          return Promise.resolve(
            jsonResponse(200, {
              authoritative: false,
              consistency: 'eventual',
              asOf: '2026-01-05T10:00:00.000Z',
              warnings: [],
              results: [
                {
                  entityType: 'product',
                  productId: 'p-1',
                  tenantId: 't-1',
                  slug: 'brake-pads',
                  name: 'Brake pads',
                  status: 'published',
                  categoryIds: [],
                  score: 1,
                },
              ],
              pagination: { page: 1, limit: 24, total: 1, totalPages: 1 },
            }),
          );
        }
        if (url.pathname === '/catalog/products') {
          return Promise.resolve(
            jsonResponse(200, {
              products: [
                {
                  id: 'p-1',
                  tenantId: 't-1',
                  name: 'Brake pads',
                  slug: 'brake-pads',
                  status: 'published',
                  variants: [{ id: 'v-1', productId: 'p-1', sku: 'S', name: 'Std', price: 100 }],
                },
              ],
              pagination: { page: 0, limit: 50, total: 1, totalPages: 1 },
            }),
          );
        }
        if (url.pathname === '/catalog/taxonomies') {
          return Promise.resolve(jsonResponse(200, { taxonomies: [], total: 0 }));
        }
        return Promise.resolve(jsonResponse(404, {}));
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/search?q=brake']}>
            <VehicleSelectionProvider>
              <SearchPage query="brake" />
            </VehicleSelectionProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect((await axeCore.run(container)).violations).toEqual([]);
    vi.unstubAllGlobals();
  });
});
