/** Tenant fulfillment detail with governed transition, shipment, tracking, and delivery actions. */

import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { FulfillmentView, ShipmentView } from '@spareparts/contracts/fulfillment-delivery';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@spareparts/ui/components/ui/table';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import {
  CopyableId,
  DetailItem,
  MerchantButton,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import { ActionPermissionNote } from '../components/states/action-permission-note';
import { FulfillmentMobileDetail } from '../components/fulfillment/fulfillment-mobile-detail';
import { AppErrorState } from '../components/states/app-error-state';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { useMerchantOrderQuery } from '../lib/orders';
import { SectionQueryError } from '../components/states/section-query-error';
import { formatStatusLabel, statusVariant } from '../lib/status';
import {
  useMerchantAppendTrackingEventMutation,
  useMerchantCreateShipmentMutation,
  useMerchantFulfillmentQuery,
  useMerchantFulfillmentShipmentsQuery,
  useMerchantFulfillmentTransitionMutation,
  useMerchantRecordDeliveryConfirmationMutation,
  useMerchantShipmentTrackingQuery,
  useMerchantShipmentTransitionMutation,
} from '../lib/fulfillment';

export function meta() {
  return getMerchantRouteMeta('fulfillment-detail');
}

/** Explicit carrier-delivery fulfillment transitions per the state machine. */
const CARRIER_TRANSITIONS: Record<string, string[]> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['dispatched', 'cancelled'],
  dispatched: ['completed'],
};
/** Explicit in-store-pickup fulfillment transitions. */
const PICKUP_TRANSITIONS: Record<string, string[]> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['completed', 'cancelled'],
};
/** Explicit shipment transitions per the state machine. */
const SHIPMENT_TRANSITIONS: Record<string, string[]> = {
  created: ['handed_to_carrier', 'failed'],
  handed_to_carrier: ['in_transit', 'failed'],
  in_transit: ['out_for_delivery', 'failed'],
  out_for_delivery: ['delivered', 'failed'],
};

const TRACKING_EVENT_OPTIONS = [
  ['shipment_accepted', 'Shipment accepted'],
  ['arrived_at_facility', 'Arrived at facility'],
  ['departed_facility', 'Departed facility'],
  ['in_transit', 'In transit'],
  ['out_for_delivery', 'Out for delivery'],
  ['exception', 'Exception'],
  ['correction', 'Correction'],
] as const;

type DialogState =
  | { kind: 'fulfillment-transition'; targetStatus: string }
  | { kind: 'create-shipment' }
  | { kind: 'shipment-transition'; shipmentId: string; targetStatus: string }
  | { kind: 'append-tracking'; shipmentId: string }
  | { kind: 'record-delivery'; shipmentId: string }
  | null;

function latestHistoryId(view: FulfillmentView | ShipmentView): string | undefined {
  return view.statusHistory.at(-1)?.id;
}

function errorOutcome(title: string, error: unknown): GovernanceActionOutcome {
  return {
    status: 'error',
    title,
    description:
      error instanceof ApiError && error.status === 409
        ? 'The current state changed before this action completed. Refresh before trying again.'
        : 'The action could not be completed. No change should be assumed.',
    correlationId: error instanceof ApiError ? error.correlationId : undefined,
  };
}

/** One shipment card with composition, governed transitions, and the tracking timeline. */
function ShipmentCard({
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
        <CopyableId value={shipment.id} label="Shipment ID" />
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
                  {formatDateTime(entry.occurredAt)}. Actor type: {entry.actorType}.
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

export default function FulfillmentDetailRoute() {
  const { fulfillmentId = '' } = useParams();
  const query = useMerchantFulfillmentQuery(fulfillmentId);
  const detailDegradation = evaluateAdminDataDegradation(query.error, Boolean(query.data));
  const shipmentsQuery = useMerchantFulfillmentShipmentsQuery(fulfillmentId);
  const fulfillmentMutation = useMerchantFulfillmentTransitionMutation(fulfillmentId);
  const shipmentCreateMutation = useMerchantCreateShipmentMutation();
  const { state } = useMerchantAuth();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [reason, setReason] = useState('');
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [eventType, setEventType] = useState<string>('in_transit');
  const [eventLocation, setEventLocation] = useState('');
  const [eventDescription, setEventDescription] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const shipmentTransitionMutation = useMerchantShipmentTransitionMutation(
    dialog?.kind === 'shipment-transition' ? dialog.shipmentId : 'none',
  );
  const appendTrackingMutation = useMerchantAppendTrackingEventMutation(
    dialog?.kind === 'append-tracking' ? dialog.shipmentId : 'none',
  );
  const recordDeliveryMutation = useMerchantRecordDeliveryConfirmationMutation(
    dialog?.kind === 'record-delivery' ? dialog.shipmentId : 'none',
  );

  const canAct =
    state.status === 'authenticated' && can(state.user.permissions, 'act', 'fulfillment');
  const fulfillment = query.data;
  // Picking identification join: fulfillment lines carry only order-line
  // references by contract; the tenant order detail supplies product names,
  // variants and SKUs. Merchants identify work by product, never by
  // internal line identifier.
  const orderQuery = useMerchantOrderQuery(fulfillment?.orderId ?? 'none');
  const orderItemsById = new Map(
    (orderQuery.data?.items ?? []).map((orderItem) => [orderItem.id, orderItem]),
  );
  const shipments = shipmentsQuery.data ?? [];

  function openDialog(next: DialogState) {
    setOutcome(null);
    setReason('');
    if (next?.kind === 'create-shipment') {
      setCarrier('');
      setTrackingNumber('');
    }
    if (next?.kind === 'append-tracking') {
      setEventType('in_transit');
      setEventLocation('');
      setEventDescription('');
    }
    if (next?.kind === 'record-delivery') {
      setRecipientName('');
    }
    fulfillmentMutation.reset();
    shipmentCreateMutation.reset();
    setDialog(next);
  }

  function submit() {
    if (!dialog || !fulfillment) return;
    const trimmedReason = reason.trim();
    if (dialog.kind === 'fulfillment-transition') {
      fulfillmentMutation.mutate(
        { status: dialog.targetStatus as never, reason: trimmedReason || undefined },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Fulfillment transition recorded',
              description: `Fulfillment status changed to ${formatStatusLabel(result.view.status)}.`,
              auditReference: latestHistoryId(result.view),
              correlationId: result.correlationId,
            }),
          onError: (error) => setOutcome(errorOutcome('Fulfillment transition failed', error)),
        },
      );
    } else if (dialog.kind === 'create-shipment') {
      shipmentCreateMutation.mutate(
        {
          fulfillmentId: fulfillment.id,
          carrier: carrier.trim(),
          trackingNumber: trackingNumber.trim() || undefined,
          items: fulfillment.items.map((item) => ({
            fulfillmentItemId: item.id,
            quantity: item.quantity,
          })),
        } as never,
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Shipment recorded',
              description: `Shipment ${result.view.id} was created in ${formatStatusLabel(result.view.status)} state.`,
              auditReference: latestHistoryId(result.view),
              correlationId: result.correlationId,
            }),
          onError: (error) => setOutcome(errorOutcome('Shipment creation failed', error)),
        },
      );
    } else if (dialog.kind === 'shipment-transition') {
      shipmentTransitionMutation.mutate(
        { status: dialog.targetStatus as never, reason: trimmedReason || undefined },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Shipment transition recorded',
              description: `Shipment status changed to ${formatStatusLabel(result.view.status)}.`,
              auditReference: latestHistoryId(result.view),
              correlationId: result.correlationId,
            }),
          onError: (error) => setOutcome(errorOutcome('Shipment transition failed', error)),
        },
      );
    } else if (dialog.kind === 'append-tracking') {
      appendTrackingMutation.mutate(
        {
          eventType: eventType as never,
          location: eventLocation.trim() || undefined,
          description: eventDescription.trim() || undefined,
        },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Tracking event recorded',
              description:
                'The event was appended to the shipment tracking timeline. Tracking events are append-only.',
              auditReference: result.view.events.at(-1)?.id,
              correlationId: result.correlationId,
            }),
          onError: (error) => setOutcome(errorOutcome('Tracking event failed', error)),
        },
      );
    } else if (dialog.kind === 'record-delivery') {
      recordDeliveryMutation.mutate(
        { recipientName: recipientName.trim() || undefined },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Delivery confirmation recorded',
              description:
                'Delivery confirmation is immutable and cannot be changed or recorded again.',
              auditReference: result.view.deliveryConfirmation?.id,
              correlationId: result.correlationId,
            }),
          onError: (error) => setOutcome(errorOutcome('Delivery confirmation failed', error)),
        },
      );
    }
  }

  const transitions = fulfillment
    ? ((fulfillment.method === 'in_store_pickup' ? PICKUP_TRANSITIONS : CARRIER_TRANSITIONS)[
        fulfillment.status
      ] ?? [])
    : [];
  const canCreateShipment = Boolean(
    fulfillment &&
    fulfillment.method === 'carrier_delivery' &&
    fulfillment.status === 'packed' &&
    shipments.length === 0,
  );
  const isPending =
    fulfillmentMutation.isPending ||
    shipmentCreateMutation.isPending ||
    shipmentTransitionMutation.isPending ||
    appendTrackingMutation.isPending ||
    recordDeliveryMutation.isPending;
  const isDestructive =
    (dialog?.kind === 'fulfillment-transition' && dialog.targetStatus === 'cancelled') ||
    (dialog?.kind === 'shipment-transition' && dialog.targetStatus === 'failed');
  const needsReason = isDestructive;
  const dialogTitle =
    dialog?.kind === 'create-shipment'
      ? 'Record shipment'
      : dialog?.kind === 'shipment-transition'
        ? `Mark shipment ${formatStatusLabel(dialog.targetStatus)}`
        : dialog?.kind === 'fulfillment-transition'
          ? `Mark fulfillment ${formatStatusLabel(dialog.targetStatus)}`
          : dialog?.kind === 'append-tracking'
            ? 'Add tracking event'
            : dialog?.kind === 'record-delivery'
              ? 'Record delivery confirmation'
              : 'Fulfillment action';

  return (
    <MerchantPage>
      <div className="hidden sm:contents">
      <MerchantPageHeader
        title="Fulfillment detail"
        description="Fulfillment composition, progression timeline, shipments, and governed logistics actions."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
        actions={
          fulfillment && canAct ? (
            <div className="hidden sm:contents">
              {transitions
                .filter((target) => target !== 'cancelled')
                .map((target) => (
                  <MerchantButton
                    key={target}
                    onClick={() =>
                      openDialog({ kind: 'fulfillment-transition', targetStatus: target })
                    }
                  >
                    Mark {formatStatusLabel(target)}
                  </MerchantButton>
                ))}
              {canCreateShipment ? (
                <MerchantButton onClick={() => openDialog({ kind: 'create-shipment' })}>
                  Record shipment
                </MerchantButton>
              ) : null}
              {transitions.includes('cancelled') ? (
                <MerchantButton
                  variant="destructive"
                  onClick={() =>
                    openDialog({ kind: 'fulfillment-transition', targetStatus: 'cancelled' })
                  }
                >
                  Cancel fulfillment
                </MerchantButton>
              ) : null}
            </div>
          ) : undefined
        }
      />
      </div>
      {state.status === 'authenticated' && !canAct && fulfillment ? (
        <ActionPermissionNote area="fulfillment actions" />
      ) : null}
      {query.isPending && !fulfillment ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading fulfillment detail.
        </div>
      ) : null}
      {query.isError && detailDegradation.mode !== 'stale' ? (
        <AppErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          title="Fulfillment detail is unavailable"
          description="Unverified information is not shown."
        />
      ) : null}
      {detailDegradation.mode === 'stale' ? (
        <DegradedDataBanner
          kind="stale"
          description="The latest refresh failed. The information below was verified earlier and remains visible only with this warning."
          correlationId={detailDegradation.view.correlationId}
          staleAt={query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toISOString() : undefined}
          staleLabel={query.dataUpdatedAt ? formatDateTime(query.dataUpdatedAt) : undefined}
          action={
            <MerchantButton type="button" onClick={() => void query.refetch()}>
              Try again
            </MerchantButton>
          }
        />
      ) : null}
      {fulfillment && detailDegradation.mode !== 'hidden' ? (
        <>
          <div className="sm:hidden">
            <FulfillmentMobileDetail
              fulfillment={fulfillment}
              transitions={transitions}
              canAct={canAct}
              canCreateShipment={canCreateShipment}
              onSelectTransition={(target) =>
                openDialog({ kind: 'fulfillment-transition', targetStatus: target })
              }
              onCreateShipment={() => openDialog({ kind: 'create-shipment' })}
            />
          </div>
          <div className="hidden sm:contents">
          <MerchantSection title="Fulfillment summary">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem
                label="Fulfillment ID"
                value={<CopyableId value={fulfillment.id} label="Fulfillment ID" />}
              />
              <DetailItem
                label="Order"
                value={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <Link
                      className="text-primary underline-offset-4 hover:underline"
                      to={`/orders/${fulfillment.orderId}`}
                    >
                      Open order
                    </Link>
                    <CopyableId value={fulfillment.orderId} label="Order ID" />
                  </span>
                }
              />
              <DetailItem label="Method" value={formatStatusLabel(fulfillment.method)} />
              <DetailItem
                label="Status"
                value={
                  <Badge variant={statusVariant(fulfillment.status)}>
                    {formatStatusLabel(fulfillment.status)}
                  </Badge>
                }
              />
              <DetailItem label="Created" value={formatDateTime(fulfillment.createdAt)} />
              <DetailItem label="Updated" value={formatDateTime(fulfillment.updatedAt)} />
              <DetailItem label="Lines" value={String(fulfillment.items.length)} />
            </dl>
          </MerchantSection>
          <MerchantSection title="Items">
            <ul className="flex flex-col gap-2 sm:hidden">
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
            <div className="hidden overflow-hidden rounded-xl border bg-card shadow-xs sm:block">
              <Table className="text-xs">
                <TableCaption className="sr-only">Fulfillment line items</TableCaption>
                <TableHeader className="bg-muted/45">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Product</TableHead>
                    <TableHead>Variant</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fulfillment.items.map((item) => {
                    const orderItem = orderItemsById.get(item.orderItemId);
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="font-medium">
                          {orderItem ? (
                            orderItem.productName
                          ) : (
                            <CopyableId value={item.orderItemId} label="Order item ID" />
                          )}
                        </TableCell>
                        <TableCell>{orderItem?.variantName ?? ''}</TableCell>
                        <TableCell className="text-right tabular-nums">{item.quantity}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </MerchantSection>
          <MerchantSection title="Timeline">
            {fulfillment.statusHistory.length ? (
              <ol className="space-y-3">
                {fulfillment.statusHistory.map((entry) => (
                  <li key={entry.id} className="border-l pl-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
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
                      {formatDateTime(entry.occurredAt)}. Actor type: {entry.actorType}.
                    </div>
                    {entry.reason ? <div className="text-xs">{entry.reason}</div> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p>No status history is recorded.</p>
            )}
          </MerchantSection>
          </div>
          {fulfillment.status === 'completed' ? (
            <div className="rounded-xl border border-border bg-card p-4 sm:p-5" role="status">
              <p className="text-sm font-medium text-card-foreground">
                This fulfillment is complete.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Delivery is finished for the fulfilled quantities. No further shipment changes are
                possible.
              </p>
              <p className="mt-3 text-sm">
                <Link
                  to={`/orders/${fulfillment.orderId}`}
                  className="font-medium text-primary underline underline-offset-4"
                >
                  Open the order
                </Link>{' '}
                to review completion and collection.
              </p>
            </div>
          ) : null}
          <MerchantSection title="Shipments">
            {shipmentsQuery.isPending ? (
              <p className="text-xs text-muted-foreground" role="status">
                Loading shipments.
              </p>
            ) : shipmentsQuery.isError ? (
              <SectionQueryError
                section="Shipments"
                error={shipmentsQuery.error}
                onRetry={() => void shipmentsQuery.refetch()}
              />
            ) : shipments.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {fulfillment.method === 'in_store_pickup'
                  ? 'In-store pickup fulfillments do not use carrier shipments.'
                  : fulfillment.status === 'packed'
                    ? 'This fulfillment is packed. Record a shipment to hand it to a carrier.'
                    : 'No shipment recorded yet. Shipments can be recorded once the fulfillment is packed.'}
              </p>
            ) : (
              <div className="space-y-4">
                {shipments.map((shipment) => (
                  <ShipmentCard
                    key={shipment.id}
                    canAct={canAct}
                    onAppendTracking={() =>
                      openDialog({ kind: 'append-tracking', shipmentId: shipment.id })
                    }
                    onRecordDelivery={() =>
                      openDialog({ kind: 'record-delivery', shipmentId: shipment.id })
                    }
                    onTransition={(targetStatus) =>
                      openDialog({
                        kind: 'shipment-transition',
                        shipmentId: shipment.id,
                        targetStatus,
                      })
                    }
                    shipment={shipment}
                  />
                ))}
              </div>
            )}
          </MerchantSection>
        </>
      ) : null}
      <GovernanceActionDialog
        actionLabel={
          dialog?.kind === 'create-shipment'
            ? 'Record shipment'
            : dialog?.kind === 'append-tracking'
              ? 'Add event'
              : dialog?.kind === 'record-delivery'
                ? 'Record confirmation'
                : 'Confirm transition'
        }
        confirmDisabled={!outcome && needsReason && reason.trim().length < 10}
        destructive={isDestructive}
        description={
          dialog?.kind === 'create-shipment'
            ? 'Records a carrier shipment for every packed fulfillment line. The shipment starts in created state and progresses through explicit governed transitions.'
            : dialog?.kind === 'shipment-transition'
              ? `Transitions this shipment to ${formatStatusLabel(dialog.targetStatus)}. ${dialog.targetStatus === 'delivered' ? 'Marking delivered does not record the immutable delivery confirmation; confirm delivery separately.' : 'Shipment transitions are recorded in audit evidence.'}`
              : dialog?.kind === 'fulfillment-transition'
                ? `Transitions this fulfillment to ${formatStatusLabel(dialog.targetStatus)}. ${dialog.targetStatus === 'cancelled' ? 'Cancelling releases allocated inventory back to available stock and cannot be reversed.' : 'The transition is recorded in audit evidence.'}`
                : dialog?.kind === 'append-tracking'
                  ? 'Appends one observational tracking event to this shipment. Tracking events are append-only and cannot be edited or removed.'
                  : dialog?.kind === 'record-delivery'
                    ? 'Records the immutable delivery confirmation for this shipment. It cannot be changed or recorded again.'
                    : ''
        }
        isSubmitting={isPending}
        onConfirm={submit}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        open={dialog !== null}
        outcome={outcome}
        requiredPermission="act:fulfillment"
        scopeItems={
          fulfillment
            ? [
                { label: 'Fulfillment', value: fulfillment.id, mono: true },
                { label: 'Order', value: fulfillment.orderId, mono: true },
                ...(dialog && 'shipmentId' in dialog
                  ? [{ label: 'Shipment', value: dialog.shipmentId, mono: true }]
                  : []),
                ...(dialog && 'targetStatus' in dialog
                  ? [{ label: 'Target status', value: formatStatusLabel(dialog.targetStatus) }]
                  : []),
              ]
            : []
        }
        title={dialogTitle}
        typedConfirmation={
          dialog?.kind === 'fulfillment-transition' && dialog.targetStatus === 'cancelled'
            ? {
                expectedText: 'CANCEL FULFILLMENT',
                label: 'Type CANCEL FULFILLMENT',
                description: 'Cancellation is irreversible and releases allocated inventory.',
              }
            : undefined
        }
      >
        {outcome?.status === 'success' &&
        dialog?.kind === 'fulfillment-transition' &&
        dialog.targetStatus === 'completed' &&
        fulfillment ? (
          <p className="text-sm">
            <Link
              to={`/orders/${fulfillment.orderId}`}
              className="font-medium text-primary underline underline-offset-4"
            >
              Open the order
            </Link>{' '}
            to review completion and collection.
          </p>
        ) : null}
        {!outcome &&
        dialog &&
        (dialog.kind === 'fulfillment-transition' || dialog.kind === 'shipment-transition') ? (
          <Field>
            <FieldLabel className="text-xs font-medium" htmlFor="fulfillment-action-reason">
              Reason{needsReason ? ' (required)' : ' (optional)'}
            </FieldLabel>
            <Textarea
              id="fulfillment-action-reason"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <FieldDescription>
              {needsReason
                ? 'Use at least 10 characters. This reason is written to audit evidence.'
                : 'Optional explanation written to audit evidence.'}
            </FieldDescription>
          </Field>
        ) : null}
        {!outcome && dialog?.kind === 'create-shipment' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="shipment-carrier">
                Carrier name
              </FieldLabel>
              <Input
                id="shipment-carrier"
                value={carrier}
                onChange={(event) => setCarrier(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="shipment-tracking">
                Tracking number (optional)
              </FieldLabel>
              <Input
                id="shipment-tracking"
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
              />
            </Field>
          </div>
        ) : null}
        {!outcome && dialog?.kind === 'append-tracking' ? (
          <div className="grid gap-3">
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="tracking-event-type">
                Event type
              </FieldLabel>
              <Select value={eventType} onValueChange={setEventType}>
                <SelectTrigger id="tracking-event-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRACKING_EVENT_OPTIONS.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel className="text-xs font-medium" htmlFor="tracking-location">
                  Location (optional)
                </FieldLabel>
                <Input
                  id="tracking-location"
                  value={eventLocation}
                  onChange={(event) => setEventLocation(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel className="text-xs font-medium" htmlFor="tracking-description">
                  Description (optional)
                </FieldLabel>
                <Input
                  id="tracking-description"
                  value={eventDescription}
                  onChange={(event) => setEventDescription(event.target.value)}
                />
              </Field>
            </div>
          </div>
        ) : null}
        {!outcome && dialog?.kind === 'record-delivery' ? (
          <Field>
            <FieldLabel className="text-xs font-medium" htmlFor="delivery-recipient">
              Recipient name (optional)
            </FieldLabel>
            <Input
              id="delivery-recipient"
              value={recipientName}
              onChange={(event) => setRecipientName(event.target.value)}
            />
            <FieldDescription>
              The name of the person who received the delivery, if recorded.
            </FieldDescription>
          </Field>
        ) : null}
      </GovernanceActionDialog>
    </MerchantPage>
  );
}
