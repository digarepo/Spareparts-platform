/**
 * Shared order receipt lines for merchant order detail surfaces.
 *
 * @remarks
 * - **Scope:** `/orders/:orderId` mobile card and desktop detail.
 * - **Authority:** recorded order amounts only, re-arranged by
 *   `decomposeOrderFinancials`; nothing is recomputed or re-derived at the
 *   storage layer.
 * - **Layout contract:** Subtotal (merchandise before VAT), VAT with the
 *   applicable rate, Total for merchandise, a rule, Delivery, then an
 *   emphasized Grand total. A recorded zero delivery renders as
 *   `ETB 0.00`, which stays visually distinct from an unverifiable record.
 */

import type { TenantOrderDetailResponse } from '@spareparts/contracts/checkout';
import { decomposeOrderFinancials } from '../../lib/format';
import type { OrderFinancialTreatment } from '../../lib/format';
import { formatMoney } from '../../lib/format';

export function orderReceiptTreatment(
  order: Pick<TenantOrderDetailResponse, 'priceTaxTreatment' | 'vatIncluded'>,
): OrderFinancialTreatment {
  if (order.priceTaxTreatment) return order.priceTaxTreatment;
  if (order.vatIncluded === true) return 'inclusive';
  if (order.vatIncluded === false) return 'exclusive';
  return 'unknown';
}

/**
 * Derives the effective VAT rate label from the recorded amounts. The rate
 * is never stored on the order contract; computing it from the recorded
 * subtotal and VAT keeps the label honest and shows the rate the customer
 * actually paid, rounded to two significant decimals.
 */
export function effectiveVatRateLabel(
  subtotalBeforeVat: string,
  vatAmount: string,
): string | null {
  const subtotal = Number(subtotalBeforeVat);
  const vat = Number(vatAmount);
  if (!Number.isFinite(subtotal) || !Number.isFinite(vat) || subtotal <= 0 || vat <= 0) {
    return null;
  }
  const percent = (vat / subtotal) * 100;
  const rounded = Math.round(percent * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)}%`;
}

/**
 * Renders receipt rows inside a `<dl>` for a consistent, verifiable record.
 */
function ConsistentReceipt({
  order,
  subtotalBeforeVat,
  vatAmount,
  deliveryAmount,
  totalAmount,
}: {
  order: TenantOrderDetailResponse;
  subtotalBeforeVat: string;
  vatAmount: string;
  deliveryAmount: string;
  totalAmount: string;
}) {
  const rateLabel = effectiveVatRateLabel(subtotalBeforeVat, vatAmount);
  // Merchandise total before delivery: the rows Subtotal + VAT sum to this.
  const merchandiseTotal = (() => {
    const total = Number(totalAmount);
    const delivery = Number(deliveryAmount);
    if (!Number.isFinite(total) || !Number.isFinite(delivery)) return totalAmount;
    return (Math.round(total * 100) - Math.round(delivery * 100)) / 100;
  })();

  return (
    <>
      <div className="flex justify-between">
        <dt className="text-muted-foreground">Subtotal</dt>
        <dd className="tabular-nums">{formatMoney(subtotalBeforeVat, order.currency)}</dd>
      </div>
      <div className="mt-1.5 flex justify-between">
        <dt className="text-muted-foreground">{rateLabel ? `VAT (${rateLabel})` : 'VAT'}</dt>
        <dd className="tabular-nums">{formatMoney(vatAmount, order.currency)}</dd>
      </div>
      <div className="mt-1.5 flex justify-between font-medium">
        <dt>Total</dt>
        <dd className="tabular-nums">{formatMoney(merchandiseTotal, order.currency)}</dd>
      </div>
      <div
        aria-hidden="true"
        className="mt-2.5 border-t border-border"
      />
      <div className="mt-2.5 flex justify-between">
        <dt className="text-muted-foreground">Delivery</dt>
        <dd className="tabular-nums">{formatMoney(deliveryAmount, order.currency)}</dd>
      </div>
      <div className="mt-1.5 flex justify-between text-base font-semibold">
        <dt>Grand total</dt>
        <dd className="tabular-nums">{formatMoney(totalAmount, order.currency)}</dd>
      </div>
    </>
  );
}

/**
 * Renders the receipt lines for an order, or the honest fallback for
 * records whose components cannot be verified.
 */
export function OrderReceiptLines({ order }: { order: TenantOrderDetailResponse }) {
  const decomposition = decomposeOrderFinancials({
    subtotalAmount: order.subtotalAmount,
    taxAmount: order.taxAmount,
    shippingAmount: order.shippingAmount,
    totalAmount: order.totalAmount,
    treatment: orderReceiptTreatment(order),
  });

  if (decomposition.kind === 'consistent') {
    return (
      <ConsistentReceipt
        order={order}
        subtotalBeforeVat={decomposition.subtotalBeforeVat}
        vatAmount={decomposition.vatAmount}
        deliveryAmount={decomposition.deliveryAmount}
        totalAmount={decomposition.totalAmount}
      />
    );
  }

  const isInconsistent = decomposition.kind === 'inconsistent';
  return (
    <>
      <div className="flex justify-between font-semibold">
        <dt>Total</dt>
        <dd className="tabular-nums">{formatMoney(order.totalAmount, order.currency)}</dd>
      </div>
      <div className="mt-2.5 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-xs text-foreground">
        <p className="font-medium">
          {isInconsistent
            ? 'Recorded breakdown does not add up to the total'
            : 'Tax treatment is not recorded for this order'}
        </p>
        <p className="mt-1 text-muted-foreground">
          {isInconsistent
            ? 'The total is the amount the customer agreed to pay. The components below are preserved exactly as recorded and are flagged for review.'
            : 'The total is the amount the customer agreed to pay. Because the tax treatment is unknown, the VAT breakdown cannot be verified and is shown as recorded.'}
        </p>
      </div>
      <div className="mt-2.5 flex justify-between text-muted-foreground">
        <dt>Subtotal as recorded</dt>
        <dd className="tabular-nums">{formatMoney(order.subtotalAmount, order.currency)}</dd>
      </div>
      <div className="mt-1.5 flex justify-between text-muted-foreground">
        <dt>VAT as recorded</dt>
        <dd className="tabular-nums">{formatMoney(order.taxAmount, order.currency)}</dd>
      </div>
      <div className="mt-1.5 flex justify-between text-muted-foreground">
        <dt>Delivery fee as recorded</dt>
        <dd className="tabular-nums">{formatMoney(order.shippingAmount, order.currency)}</dd>
      </div>
    </>
  );
}
