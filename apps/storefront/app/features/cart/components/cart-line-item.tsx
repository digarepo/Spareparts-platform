import { Minus, Package, Plus, Trash2 } from 'lucide-react';
import { Button } from '@spareparts/ui/components/ui/button';
import { Input } from '@spareparts/ui/components/ui/input';
import { FieldLabel } from '@spareparts/ui/components/ui/field';

import type { CartLine, StaleLineDiff } from '../../../lib/cart';
import { PriceDisplay } from '../../../shared/components/price-display';

/** Single cart line with observed-price staleness display and accessible quantity controls. */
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
  const setQuantity = (quantity: number) => {
    if (Number.isFinite(quantity)) onUpdateQuantity(line.lineId, Math.max(1, Math.floor(quantity)));
  };

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center rounded-md bg-surface-recessed text-muted-foreground">
          <Package className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{line.productName}</p>
          <p className="truncate text-xs text-muted-foreground">{line.variantName}</p>
          {diff?.kind === 'price_changed' && (
            <p className="mt-0.5 text-xs text-warning">
              Was <PriceDisplay amount={line.observedUnitPrice} muted strikethrough /> → now{' '}
              <PriceDisplay amount={diff.currentPrice} />
            </p>
          )}
          {diff?.kind === 'unavailable' && (
            <p className="mt-0.5 text-xs text-destructive">No longer available</p>
          )}
          {diff?.kind === 'quantity_reduced' && (
            <p className="mt-0.5 text-xs text-warning">
              Only {diff.currentQuantity ?? 0} left in stock
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 pl-[4.5rem] sm:pl-0">
        <div className="flex items-center rounded-md border border-input">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="min-h-9 min-w-9 rounded-r-none"
            aria-label={`Decrease quantity of ${line.productName}`}
            onClick={() => setQuantity(line.quantity - 1)}
            disabled={line.quantity <= 1}
          >
            <Minus className="size-4" aria-hidden />
          </Button>
          <FieldLabel className="sr-only" htmlFor={`qty-${line.lineId}`}>
            Quantity
          </FieldLabel>
          <Input
            id={`qty-${line.lineId}`}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={line.quantity}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (e.target.value.trim() !== '' && Number.isInteger(value)) setQuantity(value);
            }}
            className="h-9 w-12 rounded-none border-0 px-1 text-center text-sm shadow-none focus-visible:ring-1"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="min-h-9 min-w-9 rounded-l-none"
            aria-label={`Increase quantity of ${line.productName}`}
            onClick={() => setQuantity(line.quantity + 1)}
          >
            <Plus className="size-4" aria-hidden />
          </Button>
        </div>
        <PriceDisplay
          amount={line.observedUnitPrice * line.quantity}
          className="w-24 text-right text-sm"
        />
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => onRemove(line.lineId)}
          className="text-sm min-h-9 px-3"
        >
          <Trash2 className="size-4" aria-hidden />
          Remove
        </Button>
      </div>
    </li>
  );
}
