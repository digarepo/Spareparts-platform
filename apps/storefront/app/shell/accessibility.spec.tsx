// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import axeCore from 'axe-core';

import { RelatedItemsSection } from '../features/catalog/components/related-items';
import HelpRoute from '../routes/help';
import PoliciesRoute from '../routes/policies';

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
    const { container } = render(<RelatedItemsSection taxonomyId="tax-1" heading="More in Braking" />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // Asserting the array directly prints full violation detail on failure.
    expect((await axeCore.run(container)).violations).toEqual([]);
    vi.unstubAllGlobals();
  });
});
