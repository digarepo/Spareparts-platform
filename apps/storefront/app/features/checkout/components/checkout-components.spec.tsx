import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

import type { TenantCartGroup } from '../../../lib/cart';
import type { CheckoutQuoteView } from '../../../lib/contracts/checkout.views';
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

  it('groups review lines by seller and shows the confirmed server payable quote', () => {
    const quote: CheckoutQuoteView = {
      quoteFingerprint: 'a'.repeat(64),
      generatedAt: '2026-01-01T00:00:00.000Z',
      currency: 'ETB',
      priceTaxTreatment: 'inclusive',
      vatRate: '0.15',
      carts: [
        {
          cartId: 'cart-1',
          tenantId: 'tenant-1',
          tenantName: 'Merchant A',
          lineCount: 1,
          totalUnits: 2,
          currency: 'ETB',
          merchandiseSubtotalAmount: '1500.00',
          taxAmount: '195.65',
          shippingAmount: '50.00',
          totalAmount: '1550.00',
          vatIncluded: true,
          quoteFingerprint: 'a'.repeat(64),
        },
      ],
      totals: {
        lineCount: 1,
        totalUnits: 2,
        currency: 'ETB',
        merchandiseSubtotalAmount: '1500.00',
        taxAmount: '195.65',
        shippingAmount: '50.00',
        totalAmount: '1550.00',
      },
    };
    const html = renderToString(
      <CheckoutReview groups={[group]} itemCount={2} subtotal={1500} quote={quote} />,
    );
    expect(html).toContain('Order summary');
    expect(html).toContain('Merchant A');
    expect(html).toContain('Included VAT');
    expect(html).toContain('Delivery');
    expect(html).toContain('Total payable');
    expect(html).toContain('ETB 1,550.00');
    expect(html).toContain('server checks this quote again before placement');
  });

  it('explains that the complete payable total appears at review before placement', () => {
    const html = renderToString(<CheckoutReview groups={[group]} itemCount={2} subtotal={1500} />);
    expect(html).toContain('Seller subtotal');
    expect(html).toContain('complete payable total before placing an order');
  });

  it('uses one email format rule for display and step gating', () => {
    expect(hasEmailFormat('customer@example.com')).toBe(true);
    expect(hasEmailFormat('not-an-email')).toBe(false);
  });
});
