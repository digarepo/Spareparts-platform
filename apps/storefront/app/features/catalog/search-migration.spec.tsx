// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveBackendSort, searchResultsQueryOptions } from './search-queries';
import { SearchPage } from './pages/search-page';
import { VehicleSelectionProvider } from '../fitment/vehicle-selection-provider';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function envelopeFixture(results: unknown[], overrides: Record<string, unknown> = {}) {
  return {
    authoritative: false,
    consistency: 'eventual',
    asOf: '2026-01-05T10:00:00.000Z',
    warnings: [],
    results,
    pagination: { page: 1, limit: 24, total: results.length, totalPages: 1 },
    ...overrides,
  };
}

function hit(productId: string, tenantId = 'tenant-1') {
  return {
    entityType: 'product',
    productId,
    tenantId,
    slug: `slug-${productId}`,
    name: `Product ${productId}`,
    status: 'published',
    categoryIds: [],
    score: 1,
  };
}

function product(id: string, name: string) {
  return {
    id,
    tenantId: 'tenant-1',
    name,
    slug: `slug-${id}`,
    status: 'published',
    variants: [{ id: `${id}-v`, productId: id, sku: 'SKU', name: 'Std', price: 100 }],
  };
}

function productListBody(products: unknown[]) {
  return { products, pagination: { page: 0, limit: 50, total: products.length, totalPages: 1 } };
}

describe('search migration query', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function runQuery(
    params: Parameters<typeof searchResultsQueryOptions>[1],
    tenantId?: string,
  ) {
    const options = searchResultsQueryOptions(tenantId, params);
    return options.queryFn!({
      queryKey: options.queryKey,
      meta: undefined,
    } as never);
  }

  const baseParams = { query: 'brake', sort: 'relevance' as const, page: 1, limit: 24 };

  it('requests the search API with mapped parameters', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, envelopeFixture([])));

    await runQuery({ ...baseParams, categoryId: 'tax-9', page: 2 });

    const url = new URL(fetchMock.mock.calls[0]?.[0] as string, 'http://localhost');
    expect(url.pathname).toBe('/api/search/products');
    expect(url.searchParams.get('query')).toBe('brake');
    expect(url.searchParams.get('categoryIds')).toBe('tax-9');
    expect(url.searchParams.get('sort')).toBe('relevance');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('limit')).toBe('24');
  });

  it('hydrates hits from the authoritative catalog in ranking order', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, envelopeFixture([hit('p-1'), hit('p-2')])));
    // Catalog returns them in reverse order; rendering must follow ranking.
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, productListBody([product('p-2', 'B'), product('p-1', 'A')])),
    );

    const result = await runQuery(baseParams);

    const hydrationUrl = new URL(fetchMock.mock.calls[1]?.[0] as string, 'http://localhost');
    expect(hydrationUrl.pathname).toBe('/api/catalog/products');
    expect(hydrationUrl.searchParams.get('ids')).toBe('p-1,p-2');
    expect(result.products.map((p) => p.id)).toEqual(['p-1', 'p-2']);
  });

  it('drops hits the authoritative catalog no longer confirms', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, envelopeFixture([hit('p-1'), hit('p-stale')])),
    );
    fetchMock.mockResolvedValueOnce(jsonResponse(200, productListBody([product('p-1', 'A')])));

    const result = await runQuery(baseParams);

    expect(result.products.map((p) => p.id)).toEqual(['p-1']);
  });

  it('never hydrates when there are no hits', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, envelopeFixture([])));

    const result = await runQuery(baseParams);

    expect(result.products).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('filters cross-tenant hits before hydration in seller-storefront mode', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, envelopeFixture([hit('p-1', 'tenant-1'), hit('p-2', 'tenant-2')])),
    );
    fetchMock.mockResolvedValueOnce(jsonResponse(200, productListBody([product('p-1', 'A')])));

    await runQuery(baseParams, 'tenant-1');

    const hydrationUrl = new URL(fetchMock.mock.calls[1]?.[0] as string, 'http://localhost');
    expect(hydrationUrl.searchParams.get('ids')).toBe('p-1');
  });

  it('does not hydrate when every hit is filtered out by tenant', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, envelopeFixture([hit('p-2', 'tenant-2')])));

    await runQuery(baseParams, 'tenant-1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('propagates search failure without touching the catalog', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(503, { message: 'Search is temporarily unavailable' }),
    );

    await expect(runQuery(baseParams)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('resolveBackendSort', () => {
  it('keeps relevance when query text exists', () => {
    expect(resolveBackendSort('relevance', 'brake')).toBe('relevance');
  });

  it('degrades textless relevance to newest', () => {
    expect(resolveBackendSort('relevance', '')).toBe('newest');
    expect(resolveBackendSort('relevance', '   ')).toBe('newest');
  });

  it('maps explicit sorts to backend values', () => {
    expect(resolveBackendSort('name-asc', '')).toBe('name_asc');
    expect(resolveBackendSort('name-desc', 'x')).toBe('name_desc');
    expect(resolveBackendSort('newest', '')).toBe('newest');
  });
});

describe('SearchPage migration rendering', () => {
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

  async function renderSearch(entry: string) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[entry]}>
            <VehicleSelectionProvider>
              <SearchPage query="brake" />
            </VehicleSelectionProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  function taxonomiesAndSearchResponses() {
    fetchMock.mockImplementation((input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname === '/api/search/products') {
        return Promise.resolve(
          jsonResponse(
            200,
            envelopeFixture([hit('p-2'), hit('p-1')], {
              pagination: { page: 1, limit: 24, total: 42, totalPages: 2 },
            }),
          ),
        );
      }
      if (url.pathname === '/api/catalog/products' && url.searchParams.get('ids')) {
        return Promise.resolve(
          jsonResponse(
            200,
            productListBody([product('p-1', 'Alpha pads'), product('p-2', 'Beta discs')]),
          ),
        );
      }
      if (url.pathname === '/api/catalog/taxonomies') {
        return Promise.resolve(jsonResponse(200, { taxonomies: [], total: 0 }));
      }
      return Promise.resolve(jsonResponse(404, { message: 'not found' }));
    });
  }

  it('renders hydrated products in search ranking order with the discovery total', async () => {
    taxonomiesAndSearchResponses();
    await renderSearch('/search?q=brake');

    const text = container.textContent ?? '';
    expect(text).toContain('42 results');
    const alpha = text.indexOf('Alpha pads');
    const beta = text.indexOf('Beta discs');
    expect(beta).toBeGreaterThan(-1);
    expect(alpha).toBeGreaterThan(-1);
    // hit order was p-2 (Beta) before p-1 (Alpha)
    expect(beta).toBeLessThan(alpha);
  });

  it('renders the empty state when nothing matched', async () => {
    fetchMock.mockImplementation((input: string) => {
      const url = new URL(input, 'http://localhost');
      if (url.pathname === '/api/search/products') {
        return Promise.resolve(jsonResponse(200, envelopeFixture([])));
      }
      if (url.pathname === '/api/catalog/taxonomies') {
        return Promise.resolve(jsonResponse(200, { taxonomies: [], total: 0 }));
      }
      return Promise.resolve(jsonResponse(404, { message: 'not found' }));
    });
    await renderSearch('/search?q=nothingmatches');

    expect(container.textContent ?? '').toContain('Try a different term or browse by category');
  });
});
