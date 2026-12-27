import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { UntrackedInventoryList } from './untracked-inventory-list';

const items = [
  {
    catalogVariantId: 'variant-untracked',
    productId: 'product-1',
    productName: 'Clutch Kit',
    variantName: 'Standard',
    sku: 'CLK-STD-001',
    createdAt: '2026-12-02T09:00:00.000Z',
  },
];

describe('UntrackedInventoryList', () => {
  it('renders untracked variants without inventing quantities', () => {
    const html = renderToStaticMarkup(
      <UntrackedInventoryList
        canInitialize
        error={null}
        isPending={false}
        items={items}
        onInitialize={vi.fn()}
        total={1}
      />,
    );

    expect(html).toContain('Clutch Kit');
    expect(html).toContain('CLK-STD-001');
    expect(html).toContain('Start tracking');
    expect(html).not.toContain('On hand');
  });

  it('renders the authoritative count and load-more continuation', () => {
    const html = renderToStaticMarkup(
      <UntrackedInventoryList
        canInitialize
        error={null}
        hasNextPage
        isFetchingNextPage={false}
        isPending={false}
        items={items}
        onInitialize={vi.fn()}
        onLoadMore={vi.fn()}
        total={61}
      />,
    );

    expect(html).toContain('1 of 61 shown');
    expect(html).toContain('Load more');
  });

  it('hides initialization when the caller lacks inventory action permission', () => {
    const html = renderToStaticMarkup(
      <UntrackedInventoryList
        canInitialize={false}
        error={null}
        isPending={false}
        items={items}
        onInitialize={vi.fn()}
        total={1}
      />,
    );

    expect(html).not.toContain('Start tracking');
  });
});
