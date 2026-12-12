// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CartProvider, useCart } from './cart-context';

function Probe({ onReady }: { onReady: (value: ReturnType<typeof useCart>) => void }) {
  const cart = useCart();
  onReady(cart);
  return null;
}

describe('cart absorbServerCartLines', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: ReturnType<typeof useCart> | null = null;

  function render() {
    act(() => {
      root.render(<CartProvider>{<Probe onReady={(value) => (latest = value)} />}</CartProvider>);
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    latest = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('appends server-only lines, adopts merged quantities, and keeps local observed prices', () => {
    render();
    act(() => {
      latest!.addLine({
        tenantId: 'tenant-1',
        catalogVariantId: 'variant-1',
        productId: 'product-1',
        productName: 'Brake pads',
        variantName: 'Front',
        quantity: 2,
        observedUnitPrice: 100,
      });
    });

    act(() => {
      latest!.absorbServerCartLines([
        {
          // Shared variant: the merge combined 2 local + 1 pre-existing = 3.
          tenantId: 'tenant-1',
          tenantName: 'Seller',
          catalogVariantId: 'variant-1',
          productName: 'Brake pads',
          variantName: 'Front',
          quantity: 3,
          unitPrice: 130,
        },
        {
          tenantId: 'tenant-2',
          tenantName: 'Other seller',
          catalogVariantId: 'variant-2',
          productName: 'Oil filter',
          variantName: 'Standard',
          quantity: 1,
          unitPrice: 55,
        },
      ]);
    });

    const lines = latest!.lines;
    expect(lines.length).toBe(2);

    const shared = lines.find((l) => l.catalogVariantId === 'variant-1')!;
    // Quantity adopts the non-destructive merged sum; the observed price
    // stays what the customer actually saw so staleness detection stays honest.
    expect(shared.quantity).toBe(3);
    expect(shared.observedUnitPrice).toBe(100);

    const added = lines.find((l) => l.catalogVariantId === 'variant-2')!;
    expect(added.quantity).toBe(1);
    expect(added.observedUnitPrice).toBe(55);
    expect(added.tenantName).toBe('Other seller');
  });

  it('never drops local-only lines added before the merge settled', () => {
    render();
    act(() => {
      latest!.addLine({
        tenantId: 'tenant-1',
        catalogVariantId: 'variant-1',
        productId: 'product-1',
        productName: 'Brake pads',
        variantName: 'Front',
        quantity: 2,
        observedUnitPrice: 100,
      });
      latest!.addLine({
        tenantId: 'tenant-1',
        catalogVariantId: 'variant-new',
        productId: 'product-2',
        productName: 'Wiper blades',
        variantName: 'Pair',
        quantity: 1,
        observedUnitPrice: 40,
      });
    });

    act(() => {
      latest!.absorbServerCartLines([
        {
          tenantId: 'tenant-1',
          catalogVariantId: 'variant-1',
          productName: 'Brake pads',
          variantName: 'Front',
          quantity: 2,
          unitPrice: 100,
        },
      ]);
    });

    expect(latest!.lines.some((l) => l.catalogVariantId === 'variant-new')).toBe(true);
    expect(latest!.lines.length).toBe(2);
  });

  it('is a no-op for empty server carts', () => {
    render();
    act(() => {
      latest!.addLine({
        tenantId: 'tenant-1',
        catalogVariantId: 'variant-1',
        productId: 'product-1',
        productName: 'Brake pads',
        variantName: 'Front',
        quantity: 2,
        observedUnitPrice: 100,
      });
    });
    const before = latest!.lines;
    act(() => {
      latest!.absorbServerCartLines([]);
    });
    expect(latest!.lines).toBe(before);
  });
});
