import { PackageCheck, Truck, Warehouse } from 'lucide-react';

import type {
  OrderTrackingView,
  ShipmentTrackingView,
  TrackingEventView,
} from '../../../lib/contracts/tracking.views';
import { formatDateTime } from '../../../lib/format';
import { StatusPill } from '../../../shared/components/status-pill';

const FULFILLMENT_STATUS_LABELS: Record<string, string> = {
  created: 'Preparing',
  processing: 'Processing',
  packed: 'Packed',
  ready_for_pickup: 'Ready for pickup',
  dispatched: 'Dispatched',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const SHIPMENT_STATUS_LABELS: Record<string, string> = {
  created: 'Shipment created',
  handed_to_carrier: 'Handed to carrier',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  failed: 'Delivery failed',
};

const EVENT_TYPE_LABELS: Record<TrackingEventView['eventType'], string> = {
  shipment_accepted: 'Shipment accepted',
  arrived_at_facility: 'Arrived at facility',
  departed_facility: 'Departed facility',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  exception: 'Delivery exception',
  correction: 'Correction',
};

function methodLabel(method: 'carrier_delivery' | 'in_store_pickup'): string {
  return method === 'in_store_pickup' ? 'Store pickup' : 'Delivery';
}

function ShipmentEvents({ events }: { events: TrackingEventView[] }) {
  if (events.length === 0) {
    return <p className="mt-2 text-xs text-muted-foreground">No tracking events recorded yet.</p>;
  }
  return (
    <ol aria-label="Shipment tracking events" className="mt-2 flex flex-col">
      {events.map((event, index) => (
        <li key={event.id} className="flex gap-3">
          <div className="flex flex-col items-center">
            <span
              className={`mt-1 size-2 rounded-full ${index === events.length - 1 ? 'bg-info' : 'bg-border'}`}
              aria-hidden
            />
            {index < events.length - 1 && (
              <span className="min-h-4 w-px flex-1 bg-border" aria-hidden />
            )}
          </div>
          <div className="min-w-0 pb-3">
            <p className="text-sm text-foreground">{EVENT_TYPE_LABELS[event.eventType]}</p>
            <time dateTime={event.eventTime} className="block text-xs text-muted-foreground">
              {formatDateTime(event.eventTime)}
              {event.location ? ` · ${event.location}` : ''}
            </time>
            {event.description ? (
              <p className="mt-0.5 text-xs text-muted-foreground">{event.description}</p>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ShipmentCard({ shipment }: { shipment: ShipmentTrackingView }) {
  return (
    <div className="rounded-lg border border-border px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Truck className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="truncate text-sm font-medium text-foreground">{shipment.carrier}</p>
          {shipment.shippingService ? (
            <span className="text-xs text-muted-foreground">{shipment.shippingService}</span>
          ) : null}
        </div>
        <StatusPill
          status={shipment.status}
          label={SHIPMENT_STATUS_LABELS[shipment.status] ?? shipment.status}
        />
      </div>
      {shipment.trackingNumber ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Tracking number{' '}
          <span className="font-mono text-foreground">{shipment.trackingNumber}</span>
        </p>
      ) : null}
      {shipment.deliveryConfirmation ? (
        <p className="mt-2 rounded-md bg-success/10 px-3 py-2 text-xs text-success">
          Delivered{' '}
          <time dateTime={shipment.deliveryConfirmation.deliveredAt}>
            {formatDateTime(shipment.deliveryConfirmation.deliveredAt)}
          </time>
          {shipment.deliveryConfirmation.recipientName
            ? ` · received by ${shipment.deliveryConfirmation.recipientName}`
            : ''}
        </p>
      ) : null}
      <ShipmentEvents events={shipment.events} />
    </div>
  );
}

/**
 * Order logistics tracking (STOREUI12-102 fulfillment visibility).
 *
 * @remarks
 * - **Authority:** renders only the server-provided tracking projection.
 *   Tracking is observational visibility (Domain AK): it never mutates or
 *   redefines order state, and events are append-only evidence.
 * - **Honesty:** missing fulfillments, missing tracking numbers, and empty
 *   event histories render as explicit absence, never fabricated progress.
 */
export function OrderTrackingSection({ tracking }: { tracking: OrderTrackingView }) {
  const activeFulfillments = tracking.fulfillments.filter((f) => f.status !== 'cancelled');
  const cancelledFulfillments = tracking.fulfillments.length - activeFulfillments.length;

  if (tracking.fulfillments.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        The seller has not started preparing this order yet. Tracking appears here once
        fulfillment begins.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-2">
        {tracking.fulfillments.map((fulfillment) => (
          <li key={fulfillment.id} className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
              {fulfillment.method === 'in_store_pickup' ? (
                <Warehouse className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <PackageCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              {methodLabel(fulfillment.method)}
            </span>
            <StatusPill
              status={fulfillment.status}
              label={FULFILLMENT_STATUS_LABELS[fulfillment.status] ?? fulfillment.status}
            />
          </li>
        ))}
      </ul>
      {cancelledFulfillments > 0 && activeFulfillments.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Fulfillment for this order was cancelled. Contact the seller if this is unexpected.
        </p>
      ) : null}
      {tracking.shipments.length > 0 ? (
        <div className="flex flex-col gap-3">
          {tracking.shipments.map((shipment) => (
            <ShipmentCard key={shipment.id} shipment={shipment} />
          ))}
        </div>
      ) : activeFulfillments.some((f) => f.method === 'carrier_delivery') ? (
        <p className="text-xs text-muted-foreground">
          No shipment has been handed to a carrier yet.
        </p>
      ) : null}
    </div>
  );
}
