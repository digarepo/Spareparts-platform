import { describe, expect, it } from 'vitest';

import { diffStateChanges, humanizeAuditAction } from './humanize';

describe('humanizeAuditAction', () => {
  it('maps catalog actions to human phrases', () => {
    expect(humanizeAuditAction('catalog', 'product.create')).toBe('Product created');
    expect(humanizeAuditAction('catalog', 'product.publish')).toBe('Product published');
    expect(humanizeAuditAction('catalog', 'variant.update')).toBe('Variant updated');
  });

  it('maps inventory actions to human phrases', () => {
    expect(humanizeAuditAction('inventory', 'inventory_created')).toBe('Stock tracking started');
    expect(humanizeAuditAction('inventory', 'inventory_updated')).toBe('Stock levels changed');
  });

  it('maps order transitions to neutral action phrases', () => {
    expect(humanizeAuditAction('order', 'order_status_transition:confirmed')).toBe(
      'Order confirmation',
    );
    expect(humanizeAuditAction('order', 'order_status_transition:cancelled')).toBe(
      'Order cancellation',
    );
  });

  it('maps settings actions', () => {
    expect(humanizeAuditAction('settings', 'tenant_logo_update')).toBe('Store logo updated');
  });

  it('degrades unknown actions to readable words without invention', () => {
    expect(humanizeAuditAction('catalog', 'product.archive')).toBe('Product archive');
    expect(humanizeAuditAction('order', 'order_status_transition:refunded')).toBe(
      'Order status change to refunded',
    );
  });
});

describe('diffStateChanges', () => {
  it('renders the directive inventory example as readable field changes', () => {
    const changes = diffStateChanges(
      { onHand: 5, reserved: 0, allocated: 0, available: 5, isActive: true, isSellable: true },
      { onHand: 5, reserved: 1, allocated: 0, available: 4, isActive: true, isSellable: true },
    );
    expect(changes).toEqual([
      { label: 'Available', before: '5', after: '4' },
      { label: 'Reserved', before: '0', after: '1' },
    ]);
  });

  it('omits unchanged fields entirely', () => {
    const changes = diffStateChanges({ onHand: 3, available: 2 }, { onHand: 6, available: 2 });
    expect(changes).toEqual([{ label: 'On hand', before: '3', after: '6' }]);
  });

  it('returns no changes when either state is missing', () => {
    expect(diffStateChanges(null, { onHand: 1 })).toEqual([]);
    expect(diffStateChanges({ onHand: 1 }, null)).toEqual([]);
  });

  it('renders boolean and null values honestly', () => {
    const changes = diffStateChanges({ isSellable: false, lowStockThreshold: null }, {
      isSellable: true,
      lowStockThreshold: 5,
    });
    expect(changes).toEqual([
      { label: 'Sellable', before: 'no', after: 'yes' },
      { label: 'Low stock threshold', before: 'none', after: '5' },
    ]);
  });
});
