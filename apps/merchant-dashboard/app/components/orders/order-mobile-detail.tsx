/**
 * Mobile order detail composition.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/orders/:orderId` below the desktop
 *   breakpoint.
 * - **Authority:** every fact comes from the tenant order detail contract;
 *   lifecycle actions reuse the route's governed mutations unchanged.
 * - **Invariants:** what the customer ordered leads the hierarchy; the
 *   current permitted next action sits in the contextual action bar;
 *   destructive actions are visually separated; full identifiers and history
 *   remain available through progressive disclosure.
 */

import { Link } from 'react-router';

import { ChevronRight } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { ContextActionBar } from '@spareparts/ui/components/ui/context-action-bar';
import type { TenantOrderDetailResponse } from '@spareparts/contracts/checkout';

import { decomposeOrderFinancials, formatDateTime, formatMoney } from '../../lib/format';
import type { OrderFinancialTreatment } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import { CopyableId } from '../page';
import { MerchantMobileFooter } from '../layout/mobile-shell-footer';
import { orderShortReference } from './order-mobile-card-list';

export type OrderLifecycleStep = {
  target: 'in_progress' | 'shipped' | 'completed';
  from: string;
  label: string;
};

export interface OrderMobileDetailProps {
  /** The authoritative tenant order detail. */
  order: TenantOrderDetailResponse;
  /** Whether the operator may run governed order actions. */
  canAct: boolean;
  /** Whether the order can be confirmed. */
  canConfirm: boolean;
  /** Whether the order can be cancelled. */
  canCancel: boolean;
  /** Whether fulfillment preparation is currently permitted. */
  canPrepareFulfillment: boolean;
  /** Whether cash collection can be recorded now. */
  collectionEligible: boolean;
  /** Forward lifecycle steps for the current status. */
  lifecycleActions: OrderLifecycleStep[];
  /** Opens the governed transition dialog for one action. */
  onSelectAction: (
    action: 'confirmed' | 'cancelled' | 'in_progress' | 'shipped' | 'completed',
  ) => void;
  /** Opens the fulfillment composition dialog. */
  onPrepareFulfillment: () => void;
  /** Opens the cash collection dialog. */
  onRecordCollection: () => void;
}

function primaryAction(
  props: OrderMobileDetailProps,
): { label: string; run: () => void } | null {
  const { order, canAct, canConfirm, lifecycleActions, onSelectAction } = props;
  if (!canAct) return null;
  if (canConfirm) return { label: 'Confirm order', run: () => onSelectAction('confirmed') };
  const step = lifecycleActions.find((candidate) => order.status === candidate.from);
  if (step) return { label: step.label, run: () => onSelectAction(step.target) };
  return null;
}

/**
 * Renders the mobile order detail.
 *
 * @param props - Component props.
 * @returns The mobile-first order detail composition.
 */
function orderTreatment(order: TenantOrderDetailResponse): OrderFinancialTreatment {
  if (order.priceTaxTreatment) return order.priceTaxTreatment;
  if (order.vatIncluded === true) return 'inclusive';
  if (order.vatIncluded === false) return 'exclusive';
  return 'unknown';
}

/**
 * Financial breakdown that never presents misleading arithmetic. Consistent
 * records decompose into rows that sum exactly to the recorded total.
 * Inconsistent legacy records keep their recorded total as the authoritative
 * amount and show the components as written, flagged for review. Records
 * without a known tax treatment are ambiguous: the total is shown with an
 * explanation instead of an unverifiable decomposition.
 */
function OrderFinancialBreakdown({ order }: { order: TenantOrderDetailResponse }) {
  const decomposition = decomposeOrderFinancials({
    subtotalAmount: order.subtotalAmount,
    taxAmount: order.taxAmount,
    shippingAmount: order.shippingAmount,
    totalAmount: order.totalAmount,
    treatment: orderTreatment(order),
  });

  if (decomposition.kind === 'consistent') {
    return (
      <>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Subtotal before VAT</dt>
          <dd className="tabular-nums">
            {formatMoney(decomposition.subtotalBeforeVat, order.currency)}
          </dd>
        </div>
        <div className="mt-1.5 flex justify-between">
          <dt className="text-muted-foreground">VAT</dt>
          <dd className="tabular-nums">{formatMoney(decomposition.vatAmount, order.currency)}</dd>
        </div>
        <div className="mt-1.5 flex justify-between">
          <dt className="text-muted-foreground">Delivery fee</dt>
          <dd className="tabular-nums">
            {formatMoney(decomposition.deliveryAmount, order.currency)}
          </dd>
        </div>
        <div className="mt-2.5 flex justify-between border-t border-border pt-2.5 font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatMoney(decomposition.totalAmount, order.currency)}</dd>
        </div>
      </>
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

/**
 * Detects status/fulfillment incoherence that is visible from the recorded
 * detail. The order lifecycle is deliberately independent of fulfillment
 * transitions (test-pinned behavior), so incoherent states are possible;
 * they are surfaced honestly rather than silently trusted. Only cases
 * provable from the contract data are flagged.
 */
function fulfillmentIncoherence(order: TenantOrderDetailResponse): string | null {
  if (order.status !== 'shipped' && order.status !== 'completed') return null;
  const live = order.fulfillments.filter((f) => f.status !== 'cancelled');
  if (live.length === 0) {
    return `This order is marked ${order.status} but has no fulfillment record. The recorded status stands; whether stock was allocated and handed over cannot be verified from fulfillment evidence.`;
  }
  if (order.status === 'shipped' && !live.some((f) => f.status === 'dispatched' || f.status === 'completed')) {
    return 'This order is marked shipped but no fulfillment has been dispatched. The recorded status stands; the shipment cannot be verified from fulfillment evidence.';
  }
  if (order.status === 'completed' && !live.some((f) => f.status === 'completed')) {
    return 'This order is marked completed but no fulfillment is completed. The recorded status stands; the handover cannot be verified from fulfillment evidence.';
  }
  return null;
}

export function OrderMobileDetail(props: OrderMobileDetailProps) {
  const {
    order,
    canAct,
    canCancel,
    canPrepareFulfillment,
    collectionEligible,
    lifecycleActions,
    onSelectAction,
    onPrepareFulfillment,
    onRecordCollection,
  } = props;
  const primary = primaryAction(props);
  const secondarySteps = lifecycleActions.filter(
    (step) => order.status !== step.from || !primary || primary.label !== step.label,
  );
  const terminalNote =
    order.status === 'completed'
      ? 'This order is complete. Delivery and collection are finished.'
      : order.status === 'cancelled'
        ? 'This order was cancelled. Active inventory reservations were released.'
        : null;

  return (
    <div className="flex flex-col gap-5 pb-2">
      <header className="pt-1">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight">
            {`Order ${orderShortReference(order.id)}`}
          </h1>
          <Badge variant={statusVariant(order.status)}>{formatStatusLabel(order.status)}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          <ActivityTimestamp value={order.createdAt} />
        </p>
        <p className="mt-2 text-2xl font-semibold tabular-nums">
          {formatMoney(order.totalAmount, order.currency)}
        </p>
      </header>

      {terminalNote ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm" role="status">
          {terminalNote}
        </p>
      ) : null}

      {fulfillmentIncoherence(order) ? (
        <p
          className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-foreground"
          role="status"
        >
          {fulfillmentIncoherence(order)}
        </p>
      ) : null}

      <section aria-label="Ordered products">
        <h2 className="text-sm font-semibold">Ordered products</h2>
        <ul className="mt-2 flex flex-col gap-2">
          {order.items.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-border bg-card p-3.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium leading-snug">{item.productName}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{item.variantName}</p>
                </div>
                <p className="flex-none text-sm font-semibold tabular-nums">
                  {formatMoney(item.totalPrice, order.currency)}
                </p>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {`${item.quantity.toLocaleString()} × ${formatMoney(item.unitPrice, order.currency)}`}
                </span>
                {item.fulfilledQuantity > 0 ? (
                  <span>
                    {`${item.fulfilledQuantity.toLocaleString()} of ${item.quantity.toLocaleString()} in fulfillment`}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Financial summary">
        <h2 className="text-sm font-semibold">Payment</h2>
        <dl className="mt-2 rounded-xl border border-border bg-card p-3.5 text-sm">
          <OrderFinancialBreakdown order={order} />
          <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2.5">
            <dt className="text-muted-foreground">Payment status</dt>
            <dd>
              <Badge variant={statusVariant(order.paymentStatus)}>
                {formatStatusLabel(order.paymentStatus)}
              </Badge>
            </dd>
          </div>
          {order.paymentMethodId ? (
            <div className="mt-1.5 flex justify-between">
              <dt className="text-muted-foreground">Method</dt>
              <dd>{formatStatusLabel(order.paymentMethodId)}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {order.fulfillments.length > 0 ? (
        <section aria-label="Fulfillments">
          <h2 className="text-sm font-semibold">Fulfillment</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {order.fulfillments.map((fulfillment) => (
              <li key={fulfillment.id}>
                <Link
                  to={`/fulfillment/${fulfillment.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">
                      {formatStatusLabel(fulfillment.method)}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {`${fulfillment.itemCount.toLocaleString()} lines`}
                    </span>
                  </span>
                  <span className="flex flex-none items-center gap-1.5">
                    <Badge variant={statusVariant(fulfillment.status)}>
                      {formatStatusLabel(fulfillment.status)}
                    </Badge>
                    <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canAct &&
      (canPrepareFulfillment || collectionEligible || canCancel || secondarySteps.length > 0) ? (
        <section aria-label="More order actions">
          <h2 className="text-sm font-semibold">More actions</h2>
          <div className="mt-2 flex flex-col gap-2">
            {canPrepareFulfillment ? (
              <button
                type="button"
                onClick={onPrepareFulfillment}
                className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                Prepare fulfillment
              </button>
            ) : null}
            {collectionEligible ? (
              <button
                type="button"
                onClick={onRecordCollection}
                className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                Record cash collection
              </button>
            ) : null}
            {canCancel ? (
              <button
                type="button"
                onClick={() => onSelectAction('cancelled')}
                className="min-h-11 rounded-lg border border-destructive/40 bg-card px-4 text-sm font-medium text-destructive outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                Cancel order
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      <details className="rounded-xl border border-border bg-card">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          Order history and reference details
        </summary>
        <div className="border-t border-border px-4 py-3">
          <div className="text-xs text-muted-foreground">Full order reference</div>
          <div className="mt-1">
            <CopyableId value={order.id} label="Order ID" />
          </div>
          {order.timeline.length > 0 ? (
            <ol className="mt-4 flex flex-col gap-3">
              {order.timeline.map((entry) => (
                <li key={entry.id} className="border-l-2 border-border pl-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    {entry.previousStatus ? (
                      <>
                        <span>{formatStatusLabel(entry.previousStatus)}</span>
                        <span className="text-muted-foreground">to</span>
                      </>
                    ) : null}
                    <Badge variant={statusVariant(entry.newStatus)}>
                      {formatStatusLabel(entry.newStatus)}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {formatDateTime(entry.changedAt)}
                  </div>
                  {entry.reason ? (
                    <div className="mt-0.5 text-xs">{entry.reason}</div>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </details>

      {primary ? (
        <MerchantMobileFooter>
          <ContextActionBar
            action={
              <button
                type="button"
                onClick={primary.run}
                className="flex min-h-12 w-full items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
              >
                {primary.label}
              </button>
            }
          />
        </MerchantMobileFooter>
      ) : null}
    </div>
  );
}
