// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RelatedItemsSection } from './components/related-items';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function product(id: string, name: string) {
  return {
    id,
    tenantId: 'tenant-1',
    name,
    slug: `slug-${id}`,
    status: 'published',
    taxonomyIds: ['tax-1'],
    variants: [{ id: `${id}-v`, productId: id, sku: 'SKU', name: 'Std', price: 100 }],
  };
}

describe('RelatedItemsSection', () => {
  const fetchMock = vi.fn();
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function renderSection(props: Parameters<typeof RelatedItemsSection>[0]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <RelatedItemsSection {...props} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  it('reads siblings from the authoritative catalog with the taxonomy filter', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        products: [product('p-1', 'Brake discs'), product('p-2', 'Brake fluid')],
        pagination: { page: 0, limit: 6, total: 2, totalPages: 1 },
      }),
    );

    await renderSection({
      taxonomyId: 'tax-1',
      excludeProductId: 'p-9',
      heading: 'More in Braking',
    });

    const url = new URL(fetchMock.mock.calls[0]?.[0] as string, 'http://localhost');
    // Authoritative catalog read, never the search API — the module must
    // render even when search is degraded.
    expect(url.pathname).toBe('/api/catalog/products');
    expect(url.searchParams.get('taxonomyId')).toBe('tax-1');
    expect(url.searchParams.get('status')).toBe('published');
    expect(container.textContent).toContain('More in Braking');
    expect(container.textContent).toContain('Brake discs');
    expect(container.textContent).toContain('Brake fluid');
  });

  it('excludes the host product and never renders it as its own sibling', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        products: [product('p-1', 'Self'), product('p-2', 'Other')],
        pagination: { page: 0, limit: 6, total: 2, totalPages: 1 },
      }),
    );

    await renderSection({ taxonomyId: 'tax-1', excludeProductId: 'p-1', heading: 'More' });

    expect(container.textContent).not.toContain('Self');
    expect(container.textContent).toContain('Other');
  });

  it('over-fetches by one when an exclusion is needed so the row stays full', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        products: [],
        pagination: { page: 0, limit: 6, total: 0, totalPages: 0 },
      }),
    );

    await renderSection({
      taxonomyId: 'tax-1',
      excludeProductId: 'p-1',
      heading: 'More',
      limit: 5,
    });

    const url = new URL(fetchMock.mock.calls[0]?.[0] as string, 'http://localhost');
    expect(url.searchParams.get('limit')).toBe('6');
  });

  it('renders nothing when there are no siblings', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        products: [],
        pagination: { page: 0, limit: 5, total: 0, totalPages: 0 },
      }),
    );

    await renderSection({ taxonomyId: 'tax-1', heading: 'More in Braking' });

    expect(container.textContent ?? '').not.toContain('More in Braking');
  });

  it('renders nothing rather than breaking the page when the catalog read fails', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(500, { message: 'catalog down' }));

    await renderSection({ taxonomyId: 'tax-1', heading: 'More in Braking' });

    expect(container.textContent ?? '').not.toContain('More in Braking');
  });
});
