import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { TenantPaymentListItem } from '@spareparts/contracts/payments';

import { PaymentMobileCardList } from './payment-mobile-card-list';

function payment(overrides: Partial<TenantPaymentListItem>): TenantPaymentListItem {
  return {
    id: '01HZY0PAYMENT000000000000001',
    orderId: '01HZY0ORDER0000000000ABCDEF',
    status: 'succeeded',
    provider: 'sandbox',
    method: 'mobile_money',
    amount: { amountMinor: 174565, currency: 'ETB' },
    orderPaymentCount: 1,
    createdAt: '2026-03-01T12:00:00.000Z',
    updatedAt: '2026-03-01T12:00:00.000Z',
    ...overrides,
  } as TenantPaymentListItem;
}

function render(payments: TenantPaymentListItem[]) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <PaymentMobileCardList
        data={{
          payments,
          pagination: { page: 1, limit: 20, total: payments.length, totalPages: 1 },
        }}
        hasActiveFilters={false}
        isError={false}
        isPending={false}
        onRetry={() => undefined}
      />
    </MemoryRouter>,
  );
}

describe('payment mobile card list', () => {
  it('leads with amount, status, readable order reference, method and time', () => {
    const html = render([payment({})]);

    expect(html).toContain('ETB 1,745.65');
    expect(html).toContain('Succeeded');
    expect(html).toContain('Order ABCDEF');
    expect(html).toContain('Mobile Money');
    // The identifier is only permissible inside the navigation href, never as visible text.
    expect(html).not.toContain('>01HZY0PAYMENT000000000000001');
    expect(html).not.toContain('CopyableId');
  });

  it('never renders filler failure messaging on a successful payment', () => {
    const html = render([payment({})]);

    expect(html).not.toContain('Failure reason');
    expect(html).not.toContain('Not available');
  });

  it('renders failure evidence only when a failure exists', () => {
    const html = render([
      payment({ status: 'failed', latestFailureReason: 'Provider reported payment failure' }),
    ]);

    expect(html).toContain('Provider reported payment failure');
  });

  it('distinguishes repeated payment episodes on one order', () => {
    const html = render([payment({ orderPaymentCount: 2 })]);

    expect(html).toContain('One of 2 payments for this order');
  });

  it('does not claim repetition for a single-payment order', () => {
    const html = render([payment({ orderPaymentCount: 1 })]);

    expect(html).not.toContain('payments for this order');
  });
});
