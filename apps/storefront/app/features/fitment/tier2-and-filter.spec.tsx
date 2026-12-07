// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { searchResultsQueryOptions } from '../catalog/search-queries';
import { VehicleFitRelatedItems } from './vehicle-fit-items';
import { writeVehicleSelection } from './fitment-api';
import { VehicleSelectionProvider } from './vehicle-selection-provider';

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
    variants: [{ id: `${id}-v`, productId: id, sku: 'SKU', name: 'Std', price: 100 }],
  };
}

const selection = {
  vehicleId: 'veh-1',
  label: 'Toyota Corolla E140 (2006 to 2013)',
  year: 2010,
};

describe('restrictive fitment search wiring', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('passes vehicle and year narrowing to the search endpoint', async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/search/products')) {
        return jsonResponse(200, {
          authoritative: false,
          consistency: 'eventual',
          asOf: '2026-01-05T10:00:00.000Z',
          warnings: [],
          results: [],
          pagination: { page: 1, limit: 24, total: 0, totalPages: 0 },
        });
      }
      return jsonResponse(200, {
        products: [],
        pagination: { page: 0, limit: 50, total: 0, totalPages: 0 },
      });
    });

    const options = searchResultsQueryOptions(undefined, {
      query: 'brake',
      sort: 'relevance',
      page: 1,
      limit: 24,
      fitVehicleId: 'veh-1',
      fitYear: 2010,
    });
    await options.queryFn!({} as never);

    const searchUrl = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(searchUrl).toContain('fitVehicleId=veh-1');
    expect(searchUrl).toContain('fitYear=2010');
  });

  it('omits fitment params when narrowing is inactive', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, {
        authoritative: false,
        consistency: 'eventual',
        asOf: '2026-01-05T10:00:00.000Z',
        warnings: [],
        results: [],
        pagination: { page: 1, limit: 24, total: 0, totalPages: 0 },
      }),
    );
    const options = searchResultsQueryOptions(undefined, {
      query: 'brake',
      sort: 'relevance',
      page: 1,
      limit: 24,
    });
    await options.queryFn!({} as never);
    expect(String(fetchMock.mock.calls[0]?.[0] ?? '')).not.toContain('fitVehicleId');
  });
});

describe('VehicleFitRelatedItems', () => {
  const fetchMock = vi.fn();
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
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

  function mockFitAndHydration(ids: string[], products: unknown[]) {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/catalog/fitment/vehicles/')) {
        return jsonResponse(200, { productIds: ids });
      }
      if (url.includes('/catalog/products')) {
        return jsonResponse(200, {
          products,
          pagination: { page: 0, limit: 50, total: products.length, totalPages: 1 },
        });
      }
      return jsonResponse(404, {});
    });
  }

  async function renderSection() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <VehicleSelectionProvider>
              <VehicleFitRelatedItems excludeProductId="prod-host" />
            </VehicleSelectionProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  it('renders declared-fit siblings hydrated from the authoritative catalog', async () => {
    writeVehicleSelection(selection);
    mockFitAndHydration(
      ['prod-a', 'prod-b'],
      [product('prod-a', 'Oil filter'), product('prod-b', 'Brake pads')],
    );
    await renderSection();
    expect(container.textContent).toContain('Other parts for your vehicle');
    expect(container.textContent).toContain('Oil filter');
    expect(container.textContent).toContain('Brake pads');

    const fitUrl = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(fitUrl).toContain('/catalog/fitment/vehicles/veh-1/products');
    expect(fitUrl).toContain('year=2010');
    expect(fitUrl).toContain('excludeProductId=prod-host');
  });

  it('drops products the authoritative catalog no longer confirms', async () => {
    writeVehicleSelection(selection);
    mockFitAndHydration(['prod-a', 'prod-stale'], [product('prod-a', 'Oil filter')]);
    await renderSection();
    expect(container.textContent).toContain('Oil filter');
    expect(container.textContent).not.toContain('prod-stale');
  });

  it('renders nothing without a vehicle selection and never queries', async () => {
    mockFitAndHydration(['prod-a'], [product('prod-a', 'Oil filter')]);
    await renderSection();
    expect(container.textContent).not.toContain('Other parts for your vehicle');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders nothing when no declared fits exist', async () => {
    writeVehicleSelection(selection);
    mockFitAndHydration([], []);
    await renderSection();
    expect(container.textContent).not.toContain('Other parts for your vehicle');
  });
});
