/** Presentation panels for physical sale and stock-count workflows. */

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import type { PhysicalInventorySaleRecord } from '@spareparts/contracts/inventory';

import { CopyableId, MerchantButton } from '../page';

function quantity(value: number) {
  return <span className="tabular-nums">{value.toLocaleString()}</span>;
}

/** Shows the availability consequence of the sale before the operator confirms it. */
export function PhysicalSalePreview({
  available,
  quantity: saleQuantity,
  quantityIsValid,
}: {
  available: number;
  quantity: number;
  quantityIsValid: boolean;
}) {
  const availableAfterSale = quantityIsValid ? available - saleQuantity : available;
  const insufficient = quantityIsValid && availableAfterSale < 0;

  return (
    <section aria-label="Sale stock preview" className="rounded-lg border bg-muted/30 p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold">Available after sale</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Online reservations and allocated stock remain protected.
          </p>
        </div>
        <p className="text-lg font-semibold tabular-nums">{availableAfterSale.toLocaleString()}</p>
      </div>
      {insufficient ? (
        <p className="mt-2 text-xs font-medium text-destructive" role="alert">
          Not enough available stock. Reserved and allocated stock stay protected.
        </p>
      ) : null}
    </section>
  );
}

/** Shows recent append-only physical sale movements and offers correction entry where allowed. */
export function PhysicalSaleHistory({
  items,
  onReverseSale,
}: {
  items: readonly PhysicalInventorySaleRecord[];
  onReverseSale: (sale: PhysicalInventorySaleRecord) => void;
}) {
  return (
    <section aria-label="Recent physical sale movements" className="rounded-lg border p-3">
      <div className="mb-3">
        <h3 className="text-xs font-semibold">Recent physical sale movements</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Sale corrections create linked compensating movements. Original records stay visible.
        </p>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No physical sales have been recorded for this variant.
        </p>
      ) : (
        <ol className="space-y-2">
          {items.map((sale) => (
            <li className="rounded-md border bg-background p-2" key={sale.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-medium">Sold {quantity(sale.quantity)}</p>
                    <Badge variant={sale.status === 'reversed' ? 'neutral' : 'success'}>
                      {sale.status === 'reversed' ? 'Reversed' : 'Completed'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {sale.reference ? `Reference ${sale.reference}` : 'No counter reference'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <ActivityTimestamp value={sale.createdAt} />
                  </p>
                  <div className="text-xs text-muted-foreground">
                    Operation <CopyableId value={sale.operationId} label="sale operation" />
                  </div>
                  {sale.reversal ? (
                    <p className="text-xs text-muted-foreground">
                      Reversal reason: {sale.reversal.reason}
                    </p>
                  ) : null}
                </div>
                {sale.status === 'completed' ? (
                  <MerchantButton
                    onClick={() => onReverseSale(sale)}
                    type="button"
                    variant="outline"
                  >
                    Reverse sale
                  </MerchantButton>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Shows the physical-count discrepancy consequence without implying a stock mutation. */
export function StockCountPreview({
  countedQuantity,
  onHand,
  reserved,
  allocated,
  quantityIsValid,
}: {
  countedQuantity: number;
  onHand: number;
  reserved: number;
  allocated: number;
  quantityIsValid: boolean;
}) {
  const discrepancy = quantityIsValid ? countedQuantity - onHand : 0;
  const committedShortfall = quantityIsValid
    ? Math.max(0, reserved + allocated - countedQuantity)
    : 0;

  return (
    <section aria-label="Count preview" className="rounded-lg border bg-muted/30 p-3">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold">Count preview</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Recording the count does not change stock. Use an adjustment after investigating any
            difference.
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Discrepancy</dt>
          <dd className="text-sm font-semibold tabular-nums">{discrepancy.toLocaleString()}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Committed shortfall</dt>
          <dd className="text-sm font-semibold tabular-nums">
            {committedShortfall.toLocaleString()}
          </dd>
        </div>
      </dl>
      {committedShortfall > 0 ? (
        <p className="mt-2 text-xs font-medium text-destructive" role="alert">
          The counted quantity cannot cover every reserved or allocated unit. Investigate before
          further sales.
        </p>
      ) : null}
    </section>
  );
}
