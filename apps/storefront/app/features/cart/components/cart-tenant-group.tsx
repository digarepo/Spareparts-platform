import type { StaleLineDiff, TenantCartGroup } from '../../../lib/cart';
import { PriceDisplay } from '../../../shared/components/price-display';
import { CartLineItem } from './cart-line-item';

/**
 * Seller-grouped cart section (STOREUI12-033).
 *
 * @remarks
 * - **Scope:** cart feature.
 * - **Invariants:** a cart may span multiple tenants; each seller's lines
 *   and subtotal are presented as an explicit unit so the customer always
 *   sees who they're buying from before committing.
 */
export function CartTenantGroup({
  group,
  diffs,
  onUpdateQuantity,
  onRemove,
}: {
  group: TenantCartGroup;
  diffs: StaleLineDiff[];
  onUpdateQuantity: (lineId: string, quantity: number) => void;
  onRemove: (lineId: string) => void;
}) {
  return (
    <section
      aria-label={`Items from seller ${group.tenantName ?? group.tenantId}`}
      className="rounded-lg border border-border"
    >
      <header className="border-b border-border px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Sold by {group.tenantName ?? 'seller'}
      </header>
      <ul className="divide-y divide-border">
        {group.lines.map((line) => (
          <CartLineItem
            key={line.lineId}
            line={line}
            diff={diffs.find((d) => d.lineId === line.lineId)}
            onUpdateQuantity={onUpdateQuantity}
            onRemove={onRemove}
          />
        ))}
      </ul>
      <footer className="flex justify-end border-t border-border px-4 py-2 text-sm">
        <span className="text-muted-foreground">
          Seller subtotal:{' '}
          <PriceDisplay amount={group.subtotal} className="ml-1" />
        </span>
      </footer>
    </section>
  );
}
