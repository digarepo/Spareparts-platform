import type { CartLine, StaleLineDiff } from '../../../lib/cart';
import { PriceDisplay } from '../../../shared/components/price-display';

/**
 * Single cart line (STOREUI12-033).
 *
 * @remarks
 * - **Scope:** cart feature.
 * - **Invariants:** renders the *observed* price snapshot; staleness is
 *   shown via the diff prop and never silently corrected here.
 */
export function CartLineItem({
  line,
  diff,
  onUpdateQuantity,
  onRemove,
}: {
  line: CartLine;
  diff?: StaleLineDiff;
  onUpdateQuantity: (lineId: string, quantity: number) => void;
  onRemove: (lineId: string) => void;
}) {
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <span aria-hidden>⚙</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">
            {line.productName}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {line.variantName}
          </p>
          {diff?.kind === 'price_changed' && (
            <p className="mt-0.5 text-xs text-warning">
              Was{' '}
              <PriceDisplay
                amount={line.observedUnitPrice}
                muted
                strikethrough
              />{' '}
              → now <PriceDisplay amount={diff.currentPrice} />
            </p>
          )}
          {diff?.kind === 'unavailable' && (
            <p className="mt-0.5 text-xs text-destructive">
              No longer available
            </p>
          )}
          {diff?.kind === 'quantity_reduced' && (
            <p className="mt-0.5 text-xs text-warning">
              Only {diff.currentQuantity ?? 0} left in stock
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center justify-end gap-3 pl-[4.5rem] sm:pl-0">
        <label className="sr-only" htmlFor={`qty-${line.lineId}`}>
          Quantity
        </label>
        <input
          id={`qty-${line.lineId}`}
          type="number"
          min={1}
          value={line.quantity}
          onChange={(e) =>
            onUpdateQuantity(line.lineId, Number(e.target.value))
          }
          className="h-8 w-16 rounded-md border border-input bg-transparent px-2 text-center text-sm"
        />
        <PriceDisplay
          amount={line.observedUnitPrice * line.quantity}
          className="w-24 text-right text-sm"
        />
        <button
          type="button"
          onClick={() => onRemove(line.lineId)}
          className="text-xs text-muted-foreground hover:text-destructive"
        >
          Remove
        </button>
      </div>
    </li>
  );
}
