/** Tenant fulfillment detail with governed transition, shipment, and tracking actions. */

import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import type { FulfillmentView, ShipmentView } from '@spareparts/contracts/fulfillment-delivery';
import { Badge, Button } from '@spareparts/ui';

import { GovernanceActionDialog, type GovernanceActionOutcome } from '../components/governance';
import { CopyableId, MerchantLastRefreshed, MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { can, useMerchantAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { formatStatusLabel, statusVariant } from '../lib/status';
import {
  useMerchantCreateShipmentMutation,
  useMerchantFulfillmentShipmentsQuery,
  useMerchantFulfillmentQuery,
  useMerchantFulfillmentTransitionMutation,
  useMerchantShipmentTransitionMutation,
} from '../lib/fulfillment';
import { getMerchantRouteMeta } from '../lib/navigation';
import type { Route } from './+types/fulfillment-detail';

export function meta(_: Route.MetaArgs) {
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

const SHIPMENT_TRANSITIONS: Record<string, string[]> = {
  created: ['handed_to_carrier', 'failed'],
  handed_to_carrier: ['in_transit', 'failed'],
  in_transit: ['out_for_delivery', 'failed'],
  out_for_delivery: ['delivered', 'failed'],
};

type DialogState =
  | { kind: 'fulfillment-transition'; targetStatus: string }
  | { kind: 'create-shipment' }
  | { kind: 'shipment-transition'; shipmentId: string; targetStatus: string }
  | null;

export default function FulfillmentDetailRoute() {
  const { fulfillmentId } = useParams();
  const { state } = useMerchantAuth();
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'fulfillment');
  const query = useMerchantFulfillmentQuery(fulfillmentId ?? '');
  const shipmentsQuery = useMerchantFulfillmentShipmentsQuery(fulfillmentId ?? '');
  const [dialog, setDialog] = useState<DialogState>(null);
  const [reason, setReason] = useState('');
  const [carrier, setCarrier] = useState('');
  const [trackingReference, setTrackingReference] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const fulfillmentMutation = useMerchantFulfillmentTransitionMutation(fulfillmentId ?? '');
  const shipmentCreateMutation = useMerchantCreateShipmentMutation();
  const shipmentTransitionMutation = useMerchantShipmentTransitionMutation(
    dialog?.kind === 'shipment-transition' ? dialog.shipmentId : '',
  );

  if (query.isPending) {
    return <MerchantPage><div className="py-16 text-center text-sm text-muted-foreground" role="status">Loading fulfillment detail...</div></MerchantPage>;
  }
  if (query.isError || !query.data) {
    return <MerchantPage><div className="py-16 text-center text-sm text-muted-foreground" role="alert">Fulfillment detail could not be loaded. <button className="underline" type="button" onClick={() => void query.refetch()}>Retry</button></div></MerchantPage>;
  }
  const fulfillment: FulfillmentView = query.data;
  const transitions = (fulfillment.method === 'in_store_pickup' ? PICKUP_TRANSITIONS : CARRIER_TRANSITIONS)[fulfillment.status] ?? [];
  const shipments = shipmentsQuery.data ?? [];
  const canCreateShipment =
    fulfillment.method === 'carrier_delivery' && fulfillment.status === 'packed' && shipments.length === 0;

  function latestHistoryId(view: FulfillmentView | ShipmentView): string | undefined {
    return view.statusHistory.at(-1)?.id;
  }

  function submit() {
    const trimmedReason = reason.trim();
    if (!dialog) return;
    if (dialog.kind === 'fulfillment-transition') {
      fulfillmentMutation.mutate(
        { status: dialog.targetStatus as never, reason: trimmedReason || undefined },
        {
          onSuccess: (result) => setOutcome({
            status: 'success',
            title: 'Fulfillment transition recorded',
            auditReference: latestHistoryId(result.view),
            correlationId: result.correlationId,
          }),
          onError: (error) => setOutcome({
            status: 'error',
            title: 'Fulfillment transition failed',
            description: error instanceof Error ? error.message : 'The transition was rejected.',
          }),
        },
      );
    } else if (dialog.kind === 'create-shipment') {
      shipmentCreateMutation.mutate(
        {
          fulfillmentId: fulfillment.id,
          carrier: carrier.trim(),
          trackingNumber: trackingReference.trim() || undefined,
          items: fulfillment.items.map((item) => ({ fulfillmentItemId: item.id, quantity: item.quantity })),
        } as never,
        {
          onSuccess: (result) => setOutcome({
            status: 'success',
            title: 'Shipment recorded',
            auditReference: latestHistoryId(result.view),
            correlationId: result.correlationId,
          }),
          onError: (error) => setOutcome({
            status: 'error',
            title: 'Shipment creation failed',
            description: error instanceof Error ? error.message : 'The shipment was rejected.',
          }),
        },
      );
    } else if (dialog.kind === 'shipment-transition') {
      shipmentTransitionMutation.mutate(
        { status: dialog.targetStatus as never, reason: trimmedReason || undefined },
        {
          onSuccess: (result) => setOutcome({
            status: 'success',
            title: 'Shipment transition recorded',
            auditReference: latestHistoryId(result.view),
            correlationId: result.correlationId,
          }),
          onError: (error) => setOutcome({
            status: 'error',
            title: 'Shipment transition failed',
            description: error instanceof Error ? error.message : 'The transition was rejected.',
          }),
        },
      );
    }
  }

  const dialogOpen = dialog !== null;
  const isDestructive =
    (dialog?.kind === 'fulfillment-transition' && dialog.targetStatus === 'cancelled') ||
    (dialog?.kind === 'shipment-transition' && dialog.targetStatus === 'failed');

  return <MerchantPage>
    <MerchantPageHeader
      title="Fulfillment detail"
      description="Fulfillment composition, progression timeline, and governed logistics actions."
      metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      actions={<Button asChild variant="outline"><Link to="/fulfillment"><ArrowLeft /> Back to fulfillment</Link></Button>}
    />
    <MerchantSection title="Summary">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-sm text-muted-foreground">Fulfillment</dt><dd><CopyableId value={fulfillment.id} label="Fulfillment ID" /></dd></div>
        <div><dt className="text-sm text-muted-foreground">Order</dt><dd><CopyableId value={fulfillment.orderId} label="Order ID" /></dd></div>
        <div><dt className="text-sm text-muted-foreground">Method</dt><dd>{formatStatusLabel(fulfillment.method)}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Status</dt><dd><Badge variant={statusVariant(fulfillment.status)}>{formatStatusLabel(fulfillment.status)}</Badge></dd></div>
        <div><dt className="text-sm text-muted-foreground">Created</dt><dd>{formatDateTime(fulfillment.createdAt)}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Updated</dt><dd>{formatDateTime(fulfillment.updatedAt)}</dd></div>
      </dl>
    </MerchantSection>
    <MerchantSection title="Items">
      <ul className="divide-y">
        {fulfillment.items.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-4 py-2 text-sm">
            <CopyableId value={item.orderItemId} label="Order item ID" />
            <span className="tabular-nums">Qty {item.quantity}</span>
          </li>
        ))}
      </ul>
    </MerchantSection>
    <MerchantSection title="Timeline">
      <ol className="space-y-2">
        {fulfillment.statusHistory.map((entry) => (
          <li key={entry.id} className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={statusVariant(entry.fromStatus ?? 'unknown')}>{formatStatusLabel(entry.fromStatus ?? 'not recorded')}</Badge>
            <span aria-hidden="true">to</span>
            <Badge variant={statusVariant(entry.toStatus)}>{formatStatusLabel(entry.toStatus)}</Badge>
            <span className="text-muted-foreground">{formatDateTime(entry.occurredAt)}</span>
            {entry.reason ? <span className="text-muted-foreground">({entry.reason})</span> : null}
          </li>
        ))}
      </ol>
    </MerchantSection>
    <MerchantSection title="Shipments">
      {shipments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {fulfillment.method === 'in_store_pickup'
            ? 'In-store pickup fulfillments do not use carrier shipments.'
            : 'No shipment recorded yet. Shipments can be recorded once the fulfillment is packed.'}
        </p>
      ) : (
        <ul className="space-y-4">
          {shipments.map((shipment) => {
            const shipmentTransitions = SHIPMENT_TRANSITIONS[shipment.status] ?? [];
            return (
              <li key={shipment.id} className="space-y-2 rounded-lg border p-4">
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <CopyableId value={shipment.id} label="Shipment ID" />
                  <Badge variant={statusVariant(shipment.status)}>{formatStatusLabel(shipment.status)}</Badge>
                  <span className="text-muted-foreground">{shipment.carrier}</span>
                  <CopyableId value={shipment.trackingNumber ?? shipment.id} label="Tracking number" />
                </div>
                {canAct && shipmentTransitions.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {shipmentTransitions.map((target) => (
                      <Button key={target} size="sm" variant={target === 'failed' ? 'destructive' : 'outline'}
                        onClick={() => { setOutcome(null); setReason(''); setDialog({ kind: 'shipment-transition', shipmentId: shipment.id, targetStatus: target }); }}>
                        Mark {formatStatusLabel(target)}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </MerchantSection>
    {canAct && (transitions.length > 0 || canCreateShipment) ? (
      <MerchantSection title="Actions">
        <div className="flex flex-wrap gap-2">
          {transitions.map((target) => (
            <Button key={target} variant={target === 'cancelled' ? 'destructive' : 'outline'}
              onClick={() => { setOutcome(null); setReason(''); setDialog({ kind: 'fulfillment-transition', targetStatus: target }); }}>
              Mark {formatStatusLabel(target)}
            </Button>
          ))}
          {canCreateShipment ? (
            <Button variant="outline"
              onClick={() => { setOutcome(null); setCarrier(''); setTrackingReference(''); setDialog({ kind: 'create-shipment' }); }}>
              Record shipment
            </Button>
          ) : null}
        </div>
      </MerchantSection>
    ) : null}
    <GovernanceActionDialog
      actionLabel={dialog?.kind === 'create-shipment' ? 'Record shipment' : 'Confirm transition'}
      confirmDisabled={!outcome && dialog?.kind !== 'create-shipment' && (isDestructive ? reason.trim().length < 10 : false)}
      destructive={isDestructive}
      description={
        dialog?.kind === 'create-shipment'
          ? 'Records a carrier shipment for every packed fulfillment line. The shipment starts in created state and progresses through explicit governed transitions.'
          : dialog?.kind === 'shipment-transition'
            ? `Transitions this shipment to ${formatStatusLabel(dialog.targetStatus)}. ${dialog.targetStatus === 'delivered' ? 'Delivery confirmation is immutable once recorded.' : 'Shipment transitions are recorded in audit evidence.'}`
            : dialog?.kind === 'fulfillment-transition'
              ? `Transitions this fulfillment to ${formatStatusLabel(dialog.targetStatus)}. ${dialog.targetStatus === 'cancelled' ? 'Cancelling releases allocated inventory back to available stock and cannot be reversed.' : 'The transition is recorded in audit evidence.'}`
              : ''
      }
      isSubmitting={fulfillmentMutation.isPending || shipmentCreateMutation.isPending || shipmentTransitionMutation.isPending}
      onConfirm={submit}
      onOpenChange={(open) => { if (!open) { setDialog(null); setOutcome(null); } }}
      open={dialogOpen}
      outcome={outcome}
      requiredPermission="act:fulfillment"
      scopeItems={[
        { label: 'Fulfillment', value: fulfillment.id, mono: true },
        { label: 'Order', value: fulfillment.orderId, mono: true },
        ...(dialog?.kind === 'shipment-transition' ? [{ label: 'Shipment', value: dialog.shipmentId, mono: true }] : []),
        ...(dialog && dialog.kind !== 'create-shipment' ? [{ label: 'Target status', value: formatStatusLabel(dialog.targetStatus) }] : []),
      ]}
      title={
        dialog?.kind === 'create-shipment' ? 'Record shipment'
          : dialog?.kind === 'shipment-transition' ? `Mark shipment ${formatStatusLabel(dialog.targetStatus)}`
            : dialog?.kind === 'fulfillment-transition' ? `Mark fulfillment ${formatStatusLabel(dialog.targetStatus)}`
              : 'Fulfillment action'
      }
      typedConfirmation={dialog?.kind === 'fulfillment-transition' && dialog.targetStatus === 'cancelled'
        ? { expectedText: 'CANCEL FULFILLMENT', description: 'Type CANCEL FULFILLMENT to confirm this irreversible cancellation.' }
        : undefined}
    >
      {!outcome && dialog?.kind !== 'create-shipment' ? (
        <label className="grid gap-1 text-sm">
          <span>Reason{isDestructive ? ' (required, at least 10 characters)' : ' (optional)'}</span>
          <input className="rounded-md border bg-background px-3 py-2" value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
      ) : null}
      {!outcome && dialog?.kind === 'create-shipment' ? (
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span>Carrier name</span>
            <input className="rounded-md border bg-background px-3 py-2" value={carrier} onChange={(event) => setCarrier(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            <span>Tracking reference</span>
            <input className="rounded-md border bg-background px-3 py-2" value={trackingReference} onChange={(event) => setTrackingReference(event.target.value)} />
          </label>
        </div>
      ) : null}
    </GovernanceActionDialog>
  </MerchantPage>;
}
