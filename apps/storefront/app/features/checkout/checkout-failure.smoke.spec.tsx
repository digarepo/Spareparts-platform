import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { CustomerProvider } from '../../lib/auth/customer-context';
import { CheckoutFailurePage } from './checkout-failure-page';

/** STOREUI12-203 smoke: failure copy is explicit and cancellation-safe. */
describe('checkout failure recovery smoke', () => {
  it('renders explicit payment failure recovery without implying order cancellation', () => {
    const client = new QueryClient();
    const html = renderToString(
      <QueryClientProvider client={client}>
        <CustomerProvider>
          <MemoryRouter>
            <CheckoutFailurePage orderIds={['order-1']} paymentRequired />
          </MemoryRouter>
        </CustomerProvider>
      </QueryClientProvider>,
    );

    expect(html).toContain('Payment could not be completed');
    expect(html).toContain('not cancelled by a failed payment');
    expect(html).toContain('Back to cart');
    expect(html).toContain('order-1');
    expect(html).not.toContain('order was cancelled');
  });
});
