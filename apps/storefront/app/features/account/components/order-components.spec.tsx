import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { OrderView } from '../../../lib/contracts';
import { OrderTimeline } from './order-timeline';
import { PaymentOutcomeTimeline } from './payment-outcome-timeline';

const order: OrderView = {
  id: 'order-1',
  customerId: 'customer-1',
  statusId: 'pending',
  statusLabel: 'pending',
  items: [],
  totalItems: 0,
  lineCount: 0,
  totals: {
    subtotalAmount: '100.00',
    taxAmount: '0.00',
    shippingAmount: '0.00',
    totalAmount: '100.00',
  },
  addresses: {
    shipping: { street: 'Street', city: 'Addis Ababa', state: 'Addis Ababa', country: 'ET' },
    billing: { street: 'Street', city: 'Addis Ababa', state: 'Addis Ababa', country: 'ET' },
  },
  timestamps: { createdAt: '2026-01-01T10:00:00.000Z' },
  metadata: { paymentMethod: 'cash_on_delivery' },
};

describe('order reusable components', () => {
  it('shows authoritative progress without fabricating missing steps', () => {
    const html = renderToString(<OrderTimeline order={order} />);
    expect(html).toContain('Order placed');
    expect(html).toContain('Waiting for seller confirmation');
    expect(html).toContain('Not shipped yet');
    expect(html).not.toContain('Payment failed');
  });

  it('explains cash on delivery without creating payment session state', () => {
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <PaymentOutcomeTimeline order={order} />
      </QueryClientProvider>,
    );
    expect(html).toContain('Cash on delivery');
    expect(html).toContain('Pay when your order is delivered');
  });
});
