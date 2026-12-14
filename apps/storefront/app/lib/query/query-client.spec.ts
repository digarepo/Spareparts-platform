import { describe, expect, it } from 'vitest';

import { createStorefrontQueryClient } from './query-client';
import { queryKeys } from './keys';

describe('storefront query client SSR conventions', () => {
  it('creates isolated clients so SSR requests cannot share cached private data', () => {
    const first = createStorefrontQueryClient();
    const second = createStorefrontQueryClient();
    first.setQueryData(['private'], { secret: true });
    expect(second.getQueryData(['private'])).toBeUndefined();
  });

  it('uses a hydration-friendly stale time and disables focus refetching', () => {
    const client = createStorefrontQueryClient();
    const defaults = client.getDefaultOptions();
    expect(defaults.queries?.staleTime).toBe(60_000);
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false);
    expect(defaults.mutations?.retry).toBe(0);
  });

  it('keeps catalog keys tenant-namespaced and filter-stable', () => {
    const filters = { status: 'published', page: 1 };
    expect(queryKeys.products('tenant-a', filters)).toEqual([
      'sf',
      'catalog',
      'tenant-a',
      'products',
      filters,
    ]);
    expect(queryKeys.products('tenant-b', filters)).not.toEqual(
      queryKeys.products('tenant-a', filters),
    );
  });
});
