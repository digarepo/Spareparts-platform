import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { UntrackedInventoryList } from './untracked-inventory-list';

const response = {
  truncated: false,
  items: [
    {
      catalogVariantId: 'variant-untracked',
      productId: 'product-1',
      productName: 'Clutch Kit',
      variantName: 'Standard',
      sku: 'CLK-STD-001',
      createdAt: '2026-12-02T09:00:00.000Z',
    },
  ],
};

describe('UntrackedInventoryList', () => {
  it('renders untracked variants without inventing quantities', () => {
    const html = renderToStaticMarkup(
      <UntrackedInventoryList
        canInitialize
        data={response}
        error={null}
        isPending={false}
        onInitialize={vi.fn()}
      />,
    );

    expect(html).toContain('Clutch Kit');
    expect(html).toContain('CLK-STD-001');
    expect(html).toContain('Start tracking');
    expect(html).not.toContain('On hand');
  });

  it('hides initialization when the caller lacks inventory action permission', () => {
    const html = renderToStaticMarkup(
      <UntrackedInventoryList
        canInitialize={false}
        data={response}
        error={null}
        isPending={false}
        onInitialize={vi.fn()}
      />,
    );

    expect(html).not.toContain('Start tracking');
  });
});
