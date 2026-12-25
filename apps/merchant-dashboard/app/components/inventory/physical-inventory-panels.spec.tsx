import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { PhysicalInventorySaleRecord } from '@spareparts/contracts/inventory';
import {
  PhysicalSaleHistory,
  PhysicalSalePreview,
  StockCountPreview,
} from './physical-inventory-panels';

const sale: PhysicalInventorySaleRecord = {
  id: '01K00000000000000000000030',
  operationId: '01K00000000000000000000031',
  catalogVariantId: '01K00000000000000000000032',
  productName: 'Brake pads',
  variantName: 'Front set',
  sku: 'BRK-001',
  quantity: 2,
  channel: 'walk_in',
  reference: 'COUNTER-1001',
  staffAccountId: '01K00000000000000000000033',
  status: 'completed',
  reversal: null,
  createdAt: '2026-12-24T08:00:00.000Z',
};

describe('physical inventory workflow panels', () => {
  it('previews available stock after a valid physical sale', () => {
    const html = renderToStaticMarkup(
      <PhysicalSalePreview available={12} quantity={2} quantityIsValid />,
    );

    expect(html).toContain('Available after sale');
    expect(html).toContain('10');
    expect(html).not.toContain('Not enough available stock');
  });

  it('blocks the preview when the requested sale exceeds protected availability', () => {
    const html = renderToStaticMarkup(
      <PhysicalSalePreview available={12} quantity={13} quantityIsValid />,
    );

    expect(html).toContain('Available after sale');
    expect(html).toContain('-1');
    expect(html).toContain('Not enough available stock');
    expect(html).toContain('Reserved and allocated stock stay protected');
  });

  it('renders recent sale movements with distinct reversal state and action entry', () => {
    const reversedSale: PhysicalInventorySaleRecord = {
      ...sale,
      id: '01K00000000000000000000034',
      status: 'reversed',
      reversal: {
        movementId: '01K00000000000000000000035',
        operationId: '01K00000000000000000000036',
        reason: 'Incorrect item was scanned at the counter',
        reversedByAccountId: '01K00000000000000000000037',
        createdAt: '2026-12-24T08:05:00.000Z',
      },
    };
    const html = renderToStaticMarkup(
      <PhysicalSaleHistory items={[sale, reversedSale]} onReverseSale={vi.fn()} />,
    );

    expect(html).toContain('Recent physical sale movements');
    expect(html).toContain('COUNTER-1001');
    expect(html).toContain('Completed');
    expect(html).toContain('Reversed');
    expect(html).toContain('Reverse sale');
    expect(html).toContain('Incorrect item was scanned at the counter');
  });

  it('previews count discrepancy and committed-stock shortfall without changing stock', () => {
    const html = renderToStaticMarkup(
      <StockCountPreview
        countedQuantity={1}
        onHand={4}
        reserved={1}
        allocated={1}
        quantityIsValid
      />,
    );

    expect(html).toContain('Count preview');
    expect(html).toContain('Discrepancy');
    expect(html).toContain('-3');
    expect(html).toContain('Committed shortfall');
    expect(html).toContain('1');
    expect(html).toContain('Recording the count does not change stock');
  });
});
