import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

import type { TenantCartGroup } from '../../../lib/cart';
import { CheckoutReview } from './checkout-review';
import { CheckoutStepper } from './checkout-stepper';
import { hasEmailFormat } from './checkout-contact-form';

const group: TenantCartGroup = {
  tenantId: 'tenant-1',
  tenantName: 'Merchant A',
  itemCount: 2,
  subtotal: 1500,
  lines: [
    {
      lineId: 'line-1',
      tenantId: 'tenant-1',
      tenantName: 'Merchant A',
      catalogVariantId: 'variant-1',
      productId: 'product-1',
      productName: 'Brake pads',
      variantName: 'Front set',
      quantity: 2,
      observedUnitPrice: 750,
      addedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
};

describe('checkout reusable components', () => {
  it('marks the current checkout step accessibly', () => {
    const html = renderToString(<CheckoutStepper current="shipping" />);
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('Contact');
    expect(html).toContain('Shipping');
    expect(html).toContain('Review &amp; pay');
  });

  it('groups review lines by seller and states the pre-commitment validation', () => {
    const html = renderToString(
      <CheckoutReview groups={[group]} itemCount={2} subtotal={1500} quote={null} />,
    );
    expect(html).toContain('Order summary');
    expect(html).toContain('Merchant A');
    expect(html).toContain('Seller subtotal');
    expect(html).toContain('ETB 1,500.00');
    expect(html).toContain('validates price and availability again');
  });

  it('renders the server-quoted final total before commitment', () => {
    const quote = {
      carts: [
        {
          cartId: 'cart-1',
          tenantId: 'tenant-1',
          tenantName: 'Merchant A',
          itemCount: 2,
          currency: 'ETB' as const,
          subtotalAmount: '1500.00',
          taxAmount: '195.65',
          shippingAmount: '50.00',
          totalAmount: '1550.00',
        },
      ],
      totals: {
        itemCount: 2,
        currency: 'ETB' as const,
        subtotalAmount: '1500.00',
        shippingAmount: '50.00',
        totalAmount: '1550.00',
      },
    };
    const html = renderToString(
      <CheckoutReview groups={[group]} itemCount={2} subtotal={1500} quote={quote} />,
    );
    expect(html).toContain('Total you pay');
    expect(html).toContain('ETB 1,550.00');
    expect(html).toContain('Seller order total');
    expect(html).toContain('Delivery fee');
    expect(html).not.toContain('Calculated before order placement');
    expect(html).not.toContain('Total before tax and delivery');
  });

  it('uses one email format rule for display and step gating', () => {
    expect(hasEmailFormat('customer@example.com')).toBe(true);
    expect(hasEmailFormat('not-an-email')).toBe(false);
  });
});
