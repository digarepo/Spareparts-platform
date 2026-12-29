/**
 * Mobile fulfillment picking, packing and dispatch workspace.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/fulfillment/:fulfillmentId` below the
 *   desktop breakpoint.
 * - **Authority:** composition, status and history come from the fulfillment
 *   contract; product identification joins the tenant order detail through
 *   the same authoritative query the order surface uses.
 * - **Invariants:** products are identified by name and variant, never by
 *   internal line identifiers; the current permitted transition sits in the
 *   contextual action bar; destructive cancellation is visually separated;
 *   internal references remain available through progressive disclosure.
 */

import { Link } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { ContextActionBar } from '@spareparts/ui/components/ui/context-action-bar';
import type { FulfillmentView, ShipmentView } from '@spareparts/contracts/fulfillment-delivery';

import { useMerchantOrderQuery } from '../../lib/orders';
import { formatDateTime } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import { CopyableId } from '../page';
import { fulfillmentActionLabel } from './fulfillment-transitions';
import { ShipmentCard } from './shipment-card';
import { MerchantMobileFooter } from '../layout/mobile-shell-footer';

export interface FulfillmentMobileDetailProps {
  /** The authoritative fulfillment view. */
  fulfillment: FulfillmentView;
  /** Forward transitions permitted from the current status. */
  transitions: string[];
  /** Whether the operator may run governed fulfillment actions. */
  canAct: boolean;
  /** Whether a shipment can be recorded now. */
  canCreateShipment: boolean;
  /** Recorded shipments for this fulfillment. */
  shipments: ShipmentView[];
  /** Whether the shipments query is still loading. */
  shipmentsPending: boolean;
  /** Whether the shipments query failed. */
  shipmentsError: boolean;
  /** Retry handler for the shipments query. */
  onRetryShipments: () => void;
  /** Opens the governed transition dialog. */
  onSelectTransition: (target: string) => void;
  /** Opens the shipment creation dialog. */
  onCreateShipment: () => void;
  /** Opens the governed shipment transition dialog. */
  onShipmentTransition: (shipmentId: string, target: string) => void;
  /** Opens the tracking event dialog. */
  onAppendTracking: (shipmentId: string) => void;
  /** Opens the delivery confirmation dialog. */
  onRecordDelivery: (shipmentId: string) => void;
}

/**
 * Renders the mobile fulfillment workspace.
 *
 * @param props - Component props.
 * @returns The mobile-first fulfillment composition.
 */
export function FulfillmentMobileDetail({
  fulfillment,
  transitions,
  canAct,
  canCreateShipment,
  shipments,
  shipmentsPending,
  shipmentsError,
  onRetryShipments,
  onSelectTransition,
  onCreateShipment,
  onShipmentTransition,
  onAppendTracking,
  onRecordDelivery,
}: FulfillmentMobileDetailProps) {
  const orderQuery = useMerchantOrderQuery(fulfillment.orderId);
  const orderItemsById = new Map(
    (orderQuery.data?.items ?? []).map((orderItem) => [orderItem.id, orderItem]),
  );
  const forwardTransitions = transitions.filter((target) => target !== 'cancelled');
  const primaryTarget = forwardTransitions[0];
  const canCancel = canAct && transitions.includes('cancelled');

  return (
    <div className="flex flex-col gap-5 pb-2">
      <header className="pt-1">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight">
            {`Order ${fulfillment.orderId.slice(-6).toUpperCase()}`}
          </h1>
          <Badge variant={statusVariant(fulfillment.status)}>
            {formatStatusLabel(fulfillment.status)}
          </Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {`${formatStatusLabel(fulfillment.method)} · `}
          {formatDateTime(fulfillment.createdAt)}
        </p>
        <Link
          to={`/orders/${fulfillment.orderId}`}
          className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
        >
          Open the order for this fulfillment
        </Link>
      </header>

      <section
        aria-label={fulfillment.status === 'completed' ? 'Items prepared' : 'Products to prepare'}
      >
        <h2 className="text-sm font-semibold">
          {fulfillment.status === 'completed' ? 'Items prepared' : 'Products to prepare'}
        </h2>
        <ul className="mt-2 flex flex-col gap-2">
          {fulfillment.items.map((item) => {
            const orderItem = orderItemsById.get(item.orderItemId);
            return (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium leading-snug">
                    {orderItem ? orderItem.productName : 'Product reference unavailable'}
                  </p>
                  {orderItem ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {orderItem.variantName}
                    </p>
                  ) : (
                    <span className="mt-1 block">
                      <CopyableId value={item.orderItemId} label="Order item ID" />
                    </span>
                  )}
                </div>
                <p className="flex-none text-lg font-semibold tabular-nums">
                  {`× ${item.quantity.toLocaleString()}`}
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      {canAct && (forwardTransitions.length > 1 || canCreateShipment || canCancel) ? (
        <section aria-label="More fulfillment actions">
          <h2 className="text-sm font-semibold">More actions</h2>
          <div className="mt-2 flex flex-col gap-2">
            {forwardTransitions.slice(1).map((target) => (
              <button
                key={target}
                type="button"
                onClick={() => onSelectTransition(target)}
                className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                {fulfillmentActionLabel(target)}
              </button>
            ))}
            {canCreateShipment ? (
              <button
                type="button"
                onClick={onCreateShipment}
                className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                Record shipment
              </button>
            ) : null}
            {canCancel ? (
              <button
                type="button"
                onClick={() => onSelectTransition('cancelled')}
                className="min-h-11 rounded-lg border border-destructive/40 bg-card px-4 text-sm font-medium text-destructive outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                Cancel fulfillment
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {fulfillment.status === 'completed' && fulfillment.statusHistory.length > 0 ? (
        <section aria-label="Completion timeline">
          <h2 className="text-sm font-semibold">Timeline</h2>
          <ol className="mt-2 flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            {fulfillment.statusHistory.map((entry) => (
              <li key={entry.id} className="border-l-2 border-border pl-3">
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  {entry.fromStatus ? (
                    <>
                      <span>{formatStatusLabel(entry.fromStatus)}</span>
                      <span className="text-muted-foreground">to</span>
                    </>
                  ) : null}
                  <Badge variant={statusVariant(entry.toStatus)}>
                    {formatStatusLabel(entry.toStatus)}
                  </Badge>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {formatDateTime(entry.occurredAt)}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section aria-label="Shipments">
        <h2 className="text-sm font-semibold">Shipments</h2>
        {shipmentsPending ? (
          <p className="mt-2 text-xs text-muted-foreground" role="status">
            Loading shipments.
          </p>
        ) : shipmentsError ? (
          <div className="mt-2 rounded-xl border border-border bg-card p-4" role="alert">
            <p className="text-sm font-medium">Shipments could not be loaded</p>
            <button
              type="button"
              onClick={onRetryShipments}
              className="mt-3 min-h-11 w-full rounded-lg border border-border text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
            >
              Try again
            </button>
          </div>
        ) : shipments.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {fulfillment.method === 'in_store_pickup'
              ? 'In-store pickup fulfillments do not use carrier shipments.'
              : fulfillment.status === 'packed'
                ? 'This fulfillment is packed. Record a shipment to hand it to a carrier.'
                : 'No shipment recorded yet. Shipments can be recorded once the fulfillment is packed.'}
          </p>
        ) : (
          <div className="mt-2 flex flex-col gap-3">
            {shipments.map((shipment) => (
              <ShipmentCard
                key={shipment.id}
                canAct={canAct}
                onAppendTracking={() => onAppendTracking(shipment.id)}
                onRecordDelivery={() => onRecordDelivery(shipment.id)}
                onTransition={(target) => onShipmentTransition(shipment.id, target)}
                shipment={shipment}
              />
            ))}
          </div>
        )}
      </section>

      <details className="rounded-xl border border-border bg-card">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          History and reference details
        </summary>
        <div className="border-t border-border px-4 py-3">
          <div className="text-xs text-muted-foreground">Fulfillment reference</div>
          <div className="mt-1">
            <CopyableId value={fulfillment.id} label="Fulfillment ID" />
          </div>
          {fulfillment.statusHistory.length > 0 ? (
            <ol className="mt-4 flex flex-col gap-3">
              {fulfillment.statusHistory.map((entry) => (
                <li key={entry.id} className="border-l-2 border-border pl-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    {entry.fromStatus ? (
                      <>
                        <span>{formatStatusLabel(entry.fromStatus)}</span>
                        <span className="text-muted-foreground">to</span>
                      </>
                    ) : null}
                    <Badge variant={statusVariant(entry.toStatus)}>
                      {formatStatusLabel(entry.toStatus)}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {formatDateTime(entry.occurredAt)}
                  </div>
                  {entry.reason ? <div className="mt-0.5 text-xs">{entry.reason}</div> : null}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </details>

      {canAct && primaryTarget ? (
        <MerchantMobileFooter>
          <ContextActionBar
            action={
              <button
                type="button"
                onClick={() => onSelectTransition(primaryTarget)}
                className="flex min-h-12 w-full items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
              >
                {fulfillmentActionLabel(primaryTarget)}
              </button>
            }
          />
        </MerchantMobileFooter>
      ) : null}
    </div>
  );
}
