import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ApiError } from '../../lib/api';

vi.mock('./hooks', () => ({
  useSearchResults: () => ({
    isError: true,
    error: new ApiError({ status: 503, code: 'SEARCH_UNAVAILABLE', message: 'Search unavailable' }),
    refetch: vi.fn(),
  }),
  useTaxonomies: () => ({
    data: { taxonomies: [{ id: 'tax-1', label: 'Braking' }], total: 1 },
  }),
}));

import { SearchPage } from './pages/search-page';
import { VehicleSelectionProvider } from '../fitment/vehicle-selection-provider';

describe('STOREUI12-204 search degradation smoke', () => {
  it('keeps category fallback visible when search discovery fails', () => {
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/search?q=brake']}>
          <VehicleSelectionProvider>
            <SearchPage query="brake" />
          </VehicleSelectionProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html).toContain('Search is unavailable');
    expect(html).toContain('Braking');
    expect(html).toContain('/categories/tax-1');
  });
});
