/**
 * Shared shipment card: composition, governed transitions, tracking timeline
 * and delivery confirmation.
 *
 * @remarks
 * - **Scope:** merchant-dashboard fulfillment detail surfaces, mobile and
 *   desktop.
 * - **Authority:** shipment facts come from the shipment and tracking
 *   contracts only.
 * - **Invariants:** raw shipment references and audit actor types stay
 *   behind progressive disclosure; the primary view reads in human
 *   operational language.
 */

import { Badge } from '@spareparts/ui/components/ui/badge';
import type { ShipmentView } from '@spareparts/contracts/fulfillment-delivery';

import { formatDateTime } from '../../lib/format';
import { useMerchantShipmentTrackingQuery } from '../../lib/fulfillment';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import { CopyableId, DetailItem } from '../page';
import { MerchantButton } from '../page/merchant-button';
import { SectionQueryError } from '../states/section-query-error';
import { SHIPMENT_TRANSITIONS } from './fulfillment-transitions';

/** One shipment card with composition, governed transitions, and the tracking timeline. */
export function ShipmentCard({
  shipment,
  canAct,
  onTransition,
  onAppendTracking,
  onRecordDelivery,
}: {
  shipment: ShipmentView;
  canAct: boolean;
  onTransition: (targetStatus: string) => void;
  onAppendTracking: () => void;
  onRecordDelivery: () => void;
}) {
  const trackingQuery = useMerchantShipmentTrackingQuery(shipment.id);
  const transitions = SHIPMENT_TRANSITIONS[shipment.status] ?? [];
  const tracking = trackingQuery.data;
  const delivery = tracking?.deliveryConfirmation;
  const isFinal = shipment.status === 'delivered' || shipment.status === 'failed';
  const canRecordDelivery = shipment.status === 'delivered' && !delivery;
  const hasActions = transitions.length > 0 || !isFinal || canRecordDelivery;

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{`Shipment with ${shipment.carrier}`}</h3>
        <Badge variant={statusVariant(shipment.status)}>{formatStatusLabel(shipment.status)}</Badge>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DetailItem label="Carrier" value={shipment.carrier} />
        <DetailItem
          label="Tracking number"
          value={
            shipment.trackingNumber ? (
              <CopyableId value={shipment.trackingNumber} label="Tracking number" />
            ) : (
              'Not recorded'
            )
          }
        />
        <DetailItem label="Service" value={shipment.shippingService ?? 'Not recorded'} />
        <DetailItem label="Created" value={formatDateTime(shipment.createdAt)} />
      </dl>
      {shipment.statusHistory.length ? (
        <div>
          <h4 className="text-xs font-medium text-muted-foreground">Shipment timeline</h4>
          <ol className="mt-2 space-y-3">
            {shipment.statusHistory.map((entry) => (
              <li key={entry.id} className="border-l pl-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                  {entry.fromStatus ? (
                    <>
                      <Badge variant={statusVariant(entry.fromStatus)}>
                        {formatStatusLabel(entry.fromStatus)}
                      </Badge>
                      <span className="text-muted-foreground">to</span>
                      <Badge variant={statusVariant(entry.toStatus)}>
                        {formatStatusLabel(entry.toStatus)}
                      </Badge>
                    </>
                  ) : (
                    <>
                      <Badge variant={statusVariant(entry.toStatus)}>
                        {formatStatusLabel(entry.toStatus)}
                      </Badge>
                      <span className="text-xs font-normal text-muted-foreground">
                        initial state
                      </span>
                    </>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {formatDateTime(entry.occurredAt)}
                </div>
                {entry.reason ? <div className="text-xs">{entry.reason}</div> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div>
        <h4 className="text-xs font-medium text-muted-foreground">Tracking events</h4>
        {trackingQuery.isPending ? (
          <p className="mt-2 text-xs text-muted-foreground" role="status">
            Loading tracking events.
          </p>
        ) : trackingQuery.isError ? (
          <SectionQueryError
            section="Tracking events"
            error={trackingQuery.error}
            onRetry={() => void trackingQuery.refetch()}
          />
        ) : tracking?.events.length ? (
          <ol className="mt-2 space-y-3">
            {tracking.events.map((event) => (
              <li key={event.id} className="border-l pl-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                  <Badge variant={statusVariant(event.eventType)}>
                    {formatStatusLabel(event.eventType)}
                  </Badge>
                  <span className="text-muted-foreground">{formatDateTime(event.eventTime)}</span>
                </div>
                {event.location ? (
                  <div className="text-xs text-muted-foreground">{event.location}</div>
                ) : null}
                {event.description ? <div className="text-xs">{event.description}</div> : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">No tracking events recorded yet.</p>
        )}
        {delivery ? (
          <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
              <Badge variant="success">Delivery confirmed</Badge>
              <span className="text-muted-foreground">{formatDateTime(delivery.deliveredAt)}</span>
            </div>
            {delivery.recipientName ? (
              <div className="mt-1 text-xs">Received by {delivery.recipientName}.</div>
            ) : null}
            <div className="mt-1 text-xs text-muted-foreground">
              Delivery confirmation is immutable and cannot be changed.
            </div>
          </div>
        ) : null}
      </div>
      <details className="rounded-lg border border-border">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring">
          Reference details
        </summary>
        <div className="space-y-3 border-t border-border px-3 py-3">
          <div>
            <div className="text-xs text-muted-foreground">Shipment reference</div>
            <div className="mt-1">
              <CopyableId value={shipment.id} label="Shipment ID" />
            </div>
          </div>
          {shipment.statusHistory.length ? (
            <div>
              <div className="text-xs text-muted-foreground">Audit detail</div>
              <ul className="mt-1 space-y-1">
                {shipment.statusHistory.map((entry) => (
                  <li key={`audit-${entry.id}`} className="text-xs text-muted-foreground">
                    {`${formatStatusLabel(entry.toStatus)} · ${formatDateTime(entry.occurredAt)} · recorded by ${entry.actorType === 'system' ? 'the system' : 'a staff member'}`}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </details>
      {canAct && hasActions ? (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          {transitions.map((target) => (
            <MerchantButton
              key={target}
              variant={target === 'failed' ? 'destructive' : 'outline'}
              onClick={() => onTransition(target)}
            >
              Mark {formatStatusLabel(target)}
            </MerchantButton>
          ))}
          {!isFinal ? (
            <MerchantButton variant="outline" onClick={onAppendTracking}>
              Add tracking event
            </MerchantButton>
          ) : null}
          {canRecordDelivery ? (
            <MerchantButton variant="outline" onClick={onRecordDelivery}>
              Record delivery confirmation
            </MerchantButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

