import { OrderMobileDetail } from '../components/orders/order-mobile-detail';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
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
import { decomposeOrderFinancials, formatDateTime, formatMoney } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import { formatStatusLabel, statusVariant } from '../lib/status';
import {
  useMerchantOrderCollectionQuery,
  useMerchantOrderQuery,
  useMerchantOrderTransitionMutation,
  useMerchantRecordCollectionMutation,
  useMerchantReverseCollectionMutation,
} from '../lib/orders';
import { ActionPermissionNote } from '../components/states/action-permission-note';
import { AppErrorState } from '../components/states/app-error-state';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { SectionQueryError } from '../components/states/section-query-error';
import { useMerchantCreateFulfillmentMutation } from '../lib/fulfillment';
import type { TenantOrderDetailResponse, TenantOrderItem } from '@spareparts/contracts/checkout';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Link } from 'react-router';

export function meta() {
  return getMerchantRouteMeta('order-detail');
}

/** Units still available for fulfillment on one line: ordered minus committed. */
function remainingQuantity(item: TenantOrderItem): number {
  return Math.max(0, item.quantity - item.fulfilledQuantity);
}

/** Order-scoped fulfillment rows with direct navigation to each fulfillment. */
function OrderFulfillmentTable({ order }: { order: TenantOrderDetailResponse }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <Table className="text-xs">
        <TableCaption className="sr-only">Fulfillments for this order</TableCaption>
        <TableHeader className="bg-muted/45">
          <TableRow className="hover:bg-transparent">
            <TableHead>Fulfillment</TableHead>
            <TableHead>Method</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Lines</TableHead>
            <TableHead>Created</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.fulfillments.map((fulfillment) => (
            <TableRow key={fulfillment.id}>
              <TableCell className="font-medium">
                <span className="inline-flex flex-wrap items-center gap-2">
                  <Link
                    className="text-primary underline-offset-4 hover:underline"
                    to={`/fulfillment/${fulfillment.id}`}
                  >
                    Open fulfillment
                  </Link>
                  <CopyableId value={fulfillment.id} label="Fulfillment ID" />
                </span>
              </TableCell>
              <TableCell>{formatStatusLabel(fulfillment.method)}</TableCell>
              <TableCell>
                <Badge variant={statusVariant(fulfillment.status)}>
                  {formatStatusLabel(fulfillment.status)}
                </Badge>
              </TableCell>
              <TableCell className="text-right tabular-nums">{fulfillment.itemCount}</TableCell>
              <TableCell>{formatDateTime(fulfillment.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function desktopOrderTreatment(order: TenantOrderDetailResponse) {
  if (order.priceTaxTreatment) return order.priceTaxTreatment;
  if (order.vatIncluded === true) return 'inclusive' as const;
  if (order.vatIncluded === false) return 'exclusive' as const;
  return 'unknown' as const;
}

/**
 * Desktop financial breakdown with truthful arithmetic. Consistent records
 * decompose into rows summing exactly to the recorded total; inconsistent
 * legacy records preserve the recorded total as authoritative and flag the
 * components as written; unknown-treatment records are shown as recorded
 * with an explanation rather than an unverifiable decomposition.
 */
/** Same incoherence detection as the mobile detail; see OrderMobileDetail. */
function desktopFulfillmentIncoherence(order: TenantOrderDetailResponse): string | null {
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

function DesktopFinancialBreakdown({ order }: { order: TenantOrderDetailResponse }) {
  const decomposition = decomposeOrderFinancials({
    subtotalAmount: order.subtotalAmount,
    taxAmount: order.taxAmount,
    shippingAmount: order.shippingAmount,
    totalAmount: order.totalAmount,
    treatment: desktopOrderTreatment(order),
  });

  if (decomposition.kind === 'consistent') {
    return (
      <>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <DetailItem
            label="Subtotal before VAT"
            value={formatMoney(decomposition.subtotalBeforeVat, order.currency)}
          />
          <DetailItem label="VAT" value={formatMoney(decomposition.vatAmount, order.currency)} />
          <DetailItem
            label="Delivery fee"
            value={formatMoney(decomposition.deliveryAmount, order.currency)}
          />
          <DetailItem
            label="Order total"
            value={formatMoney(decomposition.totalAmount, order.currency)}
          />
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          Subtotal before VAT plus VAT plus delivery fee equals the order total.
        </p>
      </>
    );
  }

  const isInconsistent = decomposition.kind === 'inconsistent';
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DetailItem label="Order total" value={formatMoney(order.totalAmount, order.currency)} />
        <DetailItem
          label="Subtotal as recorded"
          value={formatMoney(order.subtotalAmount, order.currency)}
        />
        <DetailItem
          label="VAT as recorded"
          value={formatMoney(order.taxAmount, order.currency)}
        />
        <DetailItem
          label="Delivery fee as recorded"
          value={formatMoney(order.shippingAmount, order.currency)}
        />
      </dl>
      <div
        className="mt-3 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs"
        role="status"
      >
        <p className="font-medium text-foreground">
          {isInconsistent
            ? 'Recorded breakdown does not add up to the total'
            : 'Tax treatment is not recorded for this order'}
        </p>
        <p className="mt-1 text-muted-foreground">
          {isInconsistent
            ? `The order total is the amount the customer agreed to pay. The recorded components would imply ${formatMoney(decomposition.expectedTotalAmount, order.currency)} instead, so they are preserved exactly as written and flagged for review.`
            : 'The order total is the amount the customer agreed to pay. Because the tax treatment is unknown, the VAT breakdown cannot be verified and is shown as recorded.'}
        </p>
      </div>
    </>
  );
}

export default function OrderDetailRoute() {
  const { orderId = '' } = useParams();
  const query = useMerchantOrderQuery(orderId);
  const mutation = useMerchantOrderTransitionMutation(orderId);
  const { state } = useMerchantAuth();
  const [action, setAction] = useState<
    'confirmed' | 'cancelled' | 'in_progress' | 'shipped' | 'completed' | null
  >(null);
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [fulfillmentDialogOpen, setFulfillmentDialogOpen] = useState(false);
  const [fulfillmentMethod, setFulfillmentMethod] = useState<
    'carrier_delivery' | 'in_store_pickup'
  >('carrier_delivery');
  const [fulfillmentQuantities, setFulfillmentQuantities] = useState<Record<string, number>>({});
  const [fulfillmentOutcome, setFulfillmentOutcome] = useState<GovernanceActionOutcome | null>(
    null,
  );
  const [createdFulfillmentId, setCreatedFulfillmentId] = useState<string | null>(null);
  const createFulfillment = useMerchantCreateFulfillmentMutation();
  const [collectDialogOpen, setCollectDialogOpen] = useState(false);
  const [collectAmount, setCollectAmount] = useState('');
  const [collectReceipt, setCollectReceipt] = useState('');
  const [collectOutcome, setCollectOutcome] = useState<GovernanceActionOutcome | null>(null);
  const recordCollection = useMerchantRecordCollectionMutation(orderId);
  const [reverseDialogOpen, setReverseDialogOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState('');
  const [reversePassword, setReversePassword] = useState('');
  const [reverseMfa, setReverseMfa] = useState('');
  const [reverseOutcome, setReverseOutcome] = useState<GovernanceActionOutcome | null>(null);
  const reverseCollection = useMerchantReverseCollectionMutation(orderId);
  const order = query.data;
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'orders');
  const canViewCollections =
    state.status === 'authenticated' && can(state.user.permissions, 'view', 'collections');
  const canCollect =
    state.status === 'authenticated' && can(state.user.permissions, 'act', 'collections');
  const canReverse =
    state.status === 'authenticated' && can(state.user.permissions, 'act', 'reverse-collections');
  const collection = order?.collection ?? null;
  const activeCollection = collection?.status === 'recorded' ? collection : null;
  const isCashObligation =
    order?.paymentMethodId === 'cash_on_delivery' ||
    (order?.paymentMethodId == null && (order?.collection ?? null) !== null);
  const collectionEligible = Boolean(
    order &&
    isCashObligation &&
    ['shipped', 'completed'].includes(order.status) &&
    !activeCollection &&
    canCollect,
  );
  const collectionLookup = useMerchantOrderCollectionQuery(orderId, canViewCollections);
  const detailDegradation = evaluateAdminDataDegradation(query.error, Boolean(order));
  const collectionHistory = collectionLookup.data?.history ?? [];
  const canFulfill =
    state.status === 'authenticated' && can(state.user.permissions, 'act', 'fulfillment');
  const canConfirm = order?.status === 'pending';
  const hasActiveFulfillment = (order?.fulfillments ?? []).some(
    (fulfillment) => !['cancelled', 'completed'].includes(fulfillment.status),
  );
  const canCancel = Boolean(
    order &&
    ['pending', 'confirmed', 'in_progress'].includes(order.status) &&
    !hasActiveFulfillment,
  );
  const fulfillableLines = (order?.items ?? []).filter((item) => remainingQuantity(item) > 0);
  const hasFulfillableRemainder = fulfillableLines.length > 0;
  const compositionExceedsRemainder = (order?.items ?? []).some((item) => {
    const quantity = fulfillmentQuantities[item.id] ?? 0;
    return !Number.isInteger(quantity) || quantity < 0 || quantity > remainingQuantity(item);
  });
  const selectedUnits = (order?.items ?? []).reduce((total, item) => {
    const quantity = fulfillmentQuantities[item.id] ?? 0;
    return total + (Number.isInteger(quantity) && quantity > 0 ? quantity : 0);
  }, 0);
  const compositionValid = selectedUnits > 0 && !compositionExceedsRemainder;
  const canPrepareFulfillment = Boolean(
    order &&
    ['confirmed', 'in_progress'].includes(order.status) &&
    canFulfill &&
    hasFulfillableRemainder,
  );
  // Explicit forward lifecycle: order status never changes as a fulfillment
  // or payment side effect. Each step is a governed merchant action with a
  // reason, mirroring the server-side state machine exactly.
  const lifecycleActions: Array<{
    target: 'in_progress' | 'shipped' | 'completed';
    from: string;
    label: string;
  }> = [
    { target: 'in_progress', from: 'confirmed', label: 'Start preparation' },
    { target: 'shipped', from: 'in_progress', label: 'Mark as shipped' },
    { target: 'completed', from: 'shipped', label: 'Mark as completed' },
  ];
  const actionCopy: Record<string, { title: string; description: string; successTitle: string }> = {
    confirmed: {
      title: 'Confirm order',
      description: 'Confirming accepts this order for operational handling.',
      successTitle: 'Order confirmed',
    },
    cancelled: {
      title: 'Cancel order',
      description:
        'Cancellation is bounded, releases active inventory reservations, and cannot be assumed reversible.',
      successTitle: 'Order cancelled',
    },
    in_progress: {
      title: 'Start preparation',
      description: 'Starting preparation marks this order as actively being picked and packed.',
      successTitle: 'Preparation started',
    },
    shipped: {
      title: 'Mark as shipped',
      description:
        'Marking as shipped records that the goods have left for delivery. Cancellation is no longer possible afterwards.',
      successTitle: 'Order marked as shipped',
    },
    completed: {
      title: 'Mark as completed',
      description:
        'Completion is terminal: it records that delivery and collection are finished. No further status changes are possible afterwards.',
      successTitle: 'Order completed',
    },
  };

  function openFulfillmentDialog() {
    if (!order) return;
    // Default composition: every line at its remaining fulfillable quantity.
    // Complete fulfillment is the common case; the merchant reduces quantities
    // for partial fulfillment, and lines with nothing remaining start at zero.
    setFulfillmentQuantities(
      Object.fromEntries(order.items.map((item) => [item.id, remainingQuantity(item)])),
    );
    setFulfillmentMethod('carrier_delivery');
    setFulfillmentOutcome(null);
    setCreatedFulfillmentId(null);
    createFulfillment.reset();
    setFulfillmentDialogOpen(true);
  }

  function submitFulfillment() {
    if (!order) return;
    const items = order.items
      .map((item) => ({
        orderItemId: item.id,
        quantity: Math.max(
          0,
          Math.min(remainingQuantity(item), fulfillmentQuantities[item.id] ?? 0),
        ),
      }))
      .filter((item) => item.quantity > 0);
    if (items.length === 0) return;
    createFulfillment.mutate(
      { orderId: order.id, method: fulfillmentMethod, items },
      {
        onSuccess: (result) => {
          setCreatedFulfillmentId(result.view.id);
          setFulfillmentOutcome({
            status: 'success',
            title: 'Fulfillment created',
            description:
              'Stock backing converted to allocation. Continue preparation on the fulfillment detail.',
            correlationId: result.correlationId,
          });
        },
        onError: (error) =>
          setFulfillmentOutcome({
            status: 'error',
            title: 'Fulfillment creation failed',
            description:
              error instanceof ApiError && error.status === 409
                ? 'The composition is invalid for the current order state. Refresh and review fulfilled quantities before trying again.'
                : 'The fulfillment could not be created. No change should be assumed.',
            correlationId: error instanceof ApiError ? error.correlationId : undefined,
          }),
      },
    );
  }

  function openCollectDialog() {
    if (!order) return;
    setCollectAmount(order.totalAmount);
    setCollectReceipt('');
    setCollectOutcome(null);
    recordCollection.reset();
    setCollectDialogOpen(true);
  }

  function submitCollection() {
    if (!order || !collectAmount.trim()) return;
    recordCollection.mutate(
      {
        collectedAmount: collectAmount.trim(),
        ...(collectReceipt.trim() ? { receiptReference: collectReceipt.trim() } : {}),
      },
      {
        onSuccess: (result) =>
          setCollectOutcome({
            status: 'success',
            title: result.alreadyRecorded ? 'Collection already recorded' : 'Collection recorded',
            description: result.alreadyRecorded
              ? 'An identical collection was already active for this order. No duplicate was created.'
              : `Full cash collection of ${formatMoney(result.collection.collectedAmount, result.collection.currency)} is recorded. The order can now be completed.`,
            correlationId: result.correlationReference,
          }),
        onError: (error) =>
          setCollectOutcome({
            status: 'error',
            title: 'Collection recording failed',
            description:
              error instanceof ApiError && error.status === 409
                ? 'This order cannot accept a collection in its current state: the amount must equal the full order total, the order must be fully shipped, and the order must be a cash-on-delivery obligation.'
                : 'The collection could not be recorded. No change should be assumed.',
            correlationId: error instanceof ApiError ? error.correlationId : undefined,
          }),
      },
    );
  }

  function openReverseDialog() {
    setReverseReason('');
    setReversePassword('');
    setReverseMfa('');
    setReverseOutcome(null);
    reverseCollection.reset();
    setReverseDialogOpen(true);
  }

  function submitReversal() {
    if (!order || reverseReason.trim().length < 10 || !reversePassword) return;
    reverseCollection.mutate(
      {
        reason: reverseReason.trim(),
        stepUpPassword: reversePassword,
        ...(reverseMfa.trim() ? { stepUpMfaCode: reverseMfa.trim() } : {}),
      },
      {
        onSuccess: (result) =>
          setReverseOutcome({
            status: 'success',
            title: 'Collection reversed',
            description:
              'The collection record was corrected and the payment obligation is open again. Delivery history is preserved; this is not a refund.',
            correlationId: result.correlationReference,
          }),
        onError: (error) =>
          setReverseOutcome({
            status: 'error',
            title: 'Collection reversal failed',
            description:
              error instanceof ApiError && error.status === 403
                ? 'Step-up authentication failed. Check your current password and, when MFA is enabled, the fresh authenticator code.'
                : error instanceof ApiError && error.status === 409
                  ? 'There is no active collection to reverse on this order.'
                  : 'The reversal could not be completed. No change should be assumed.',
            correlationId: error instanceof ApiError ? error.correlationId : undefined,
          }),
      },
    );
  }

  function submit() {
    if (!action || reason.trim().length < 10) return;
    mutation.mutate(
      { targetStatus: action, reason: reason.trim() },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: actionCopy[action]?.successTitle ?? 'Order updated',
            description: `Order status changed from ${result.previousStatus} to ${result.newStatus}.`,
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) =>
          setOutcome({
            status: 'error',
            title: 'Order action failed',
            description:
              error instanceof ApiError && error.status === 409
                ? 'The order state changed before this action completed. Refresh before trying again.'
                : 'The order action could not be completed. No status change should be assumed.',
            correlationId: error instanceof ApiError ? error.correlationId : undefined,
          }),
      },
    );
  }

  return (
    <MerchantPage>
      <div className="hidden sm:contents">
      <MerchantPageHeader
        title="Order detail"
        description="Order lines, progress, payment, and history for your store."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
        actions={
          order ? (
            <div className="hidden sm:contents">
              <MerchantButton
                disabled={!canAct || !canConfirm}
                onClick={() => {
                  setAction('confirmed');
                  setOutcome(null);
                  mutation.reset();
                }}
              >
                Confirm order
              </MerchantButton>
              <MerchantButton
                variant="outline"
                disabled={!canPrepareFulfillment}
                onClick={openFulfillmentDialog}
              >
                Prepare fulfillment
              </MerchantButton>
              {lifecycleActions
                .filter((step) => order.status === step.from)
                .map((step) => (
                  <MerchantButton
                    key={step.target}
                    variant="outline"
                    disabled={!canAct}
                    onClick={() => {
                      setAction(step.target);
                      setOutcome(null);
                      mutation.reset();
                    }}
                  >
                    {step.label}
                  </MerchantButton>
                ))}
              <MerchantButton
                variant="destructive"
                disabled={!canAct || !canCancel}
                onClick={() => {
                  setAction('cancelled');
                  setOutcome(null);
                  mutation.reset();
                }}
              >
                Cancel order
              </MerchantButton>
            </div>
          ) : undefined
        }
      />
      </div>
      {state.status === 'authenticated' && !canAct && order ? (
        <ActionPermissionNote area="order actions" />
      ) : null}
      {query.isPending && !order ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading order detail.
        </div>
      ) : null}
      {query.isError && detailDegradation.mode !== 'stale' ? (
        <AppErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          title="Order detail is unavailable"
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
      {order && detailDegradation.mode !== 'hidden' ? (
        <>
          <div className="sm:hidden">
            <OrderMobileDetail
              order={order}
              canAct={canAct}
              canConfirm={canConfirm}
              canCancel={canCancel}
              canPrepareFulfillment={canPrepareFulfillment}
              collectionEligible={collectionEligible}
              lifecycleActions={lifecycleActions}
              onSelectAction={(next) => {
                setAction(next);
                setOutcome(null);
                mutation.reset();
              }}
              onPrepareFulfillment={openFulfillmentDialog}
              onRecordCollection={openCollectDialog}
            />
          </div>
          <div className="hidden sm:contents">
          <MerchantSection title="Order summary">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem
                label="Order ID"
                value={<CopyableId value={order.id} label="Order ID" />}
              />
              <DetailItem
                label="Status"
                value={
                  <Badge variant={statusVariant(order.status)}>
                    {formatStatusLabel(order.status)}
                  </Badge>
                }
              />
              <DetailItem label="Created" value={formatDateTime(order.createdAt)} />
              <DetailItem label="Total" value={formatMoney(order.totalAmount, 'ETB')} />
              <DetailItem
                label="Payment"
                value={
                  <Badge variant={statusVariant(order.paymentStatus)}>
                    {formatStatusLabel(order.paymentStatus)}
                  </Badge>
                }
              />
              <DetailItem
                label="Fulfillment"
                value={
                  <Badge variant={statusVariant(order.fulfillmentStatus)}>
                    {formatStatusLabel(order.fulfillmentStatus)}
                  </Badge>
                }
              />
              <DetailItem label="Ordered units" value={String(order.totalItems)} />
              <DetailItem label="Order lines" value={String(order.lineCount)} />
            </dl>
          </MerchantSection>
          {order.status === 'completed' ? (
            <div className="rounded-xl border border-border bg-card p-4 sm:p-5" role="status">
              <p className="text-sm font-medium text-card-foreground">This order is complete.</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Delivery and collection are finished. No further status changes are possible.
              </p>
              <p className="mt-3 text-sm">
                <Link
                  to="/orders"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  Return to the order list
                </Link>
              </p>
            </div>
          ) : null}
          {order.status === 'cancelled' ? (
            <div className="rounded-xl border border-border bg-card p-4 sm:p-5" role="status">
              <p className="text-sm font-medium text-card-foreground">This order was cancelled.</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Active inventory reservations were released. No further status changes are possible.
              </p>
              <p className="mt-3 text-sm">
                <Link
                  to="/orders"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  Return to the order list
                </Link>
              </p>
            </div>
          ) : null}
          {desktopFulfillmentIncoherence(order) ? (
            <div
              className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-xs text-foreground"
              role="status"
            >
              {desktopFulfillmentIncoherence(order)}
            </div>
          ) : null}
          <MerchantSection title="Financial breakdown">
            <DesktopFinancialBreakdown order={order} />
          </MerchantSection>
          {canViewCollections && (collection || isCashObligation) ? (
            <MerchantSection
              title="Cash collection"
              actions={
                <div className="flex flex-wrap gap-2">
                  {collectionEligible ? (
                    <MerchantButton onClick={openCollectDialog} type="button">
                      Record cash collection
                    </MerchantButton>
                  ) : null}
                  {activeCollection && canReverse ? (
                    <MerchantButton variant="destructive" onClick={openReverseDialog} type="button">
                      Reverse collection
                    </MerchantButton>
                  ) : null}
                </div>
              }
            >
              {collection ? (
                <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <DetailItem
                    label="Status"
                    value={
                      <Badge variant={activeCollection ? 'success' : 'warning'}>
                        {activeCollection ? 'Collected' : 'Reversed, payment outstanding'}
                      </Badge>
                    }
                  />
                  <DetailItem
                    label="Expected amount"
                    value={formatMoney(collection.expectedAmount, collection.currency)}
                  />
                  <DetailItem
                    label="Collected amount"
                    value={formatMoney(collection.collectedAmount, collection.currency)}
                  />
                  <DetailItem label="Collected at" value={formatDateTime(collection.collectedAt)} />
                  <DetailItem
                    label="Receipt reference"
                    value={collection.receiptReference ?? 'Not provided'}
                  />
                  <DetailItem label="Recorded at" value={formatDateTime(collection.recordedAt)} />
                  {collection.status === 'reversed' && collection.reversedAt ? (
                    <DetailItem label="Reversed at" value={formatDateTime(collection.reversedAt)} />
                  ) : null}
                </dl>
              ) : null}
              {collection?.status === 'reversed' ? (
                <div className="mt-3 rounded-xl border border-dashed p-4">
                  <p className="text-sm font-medium">Collection corrected</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {collection.reversalReason
                      ? `Reason: ${collection.reversalReason}`
                      : 'The record was corrected by an authorized staff member.'}{' '}
                    This is a record correction, not a customer refund. The payment obligation is
                    open again and a new collection can be recorded.
                  </p>
                </div>
              ) : null}
              {!collection ? (
                <p className="text-sm text-muted-foreground">
                  {isCashObligation
                    ? 'Cash on delivery. Collect the full order total once the shipment is dispatched, then record it here before completing the order.'
                    : 'No cash collection is expected for this order.'}
                </p>
              ) : null}
              {collectionLookup.isError ? (
                <div className="mt-4">
                  <SectionQueryError
                    section="Cash collection history"
                    error={collectionLookup.error}
                    onRetry={() => void collectionLookup.refetch()}
                  />
                </div>
              ) : null}
              {!collectionLookup.isError && collectionHistory.length > 1 ? (
                <div className="mt-4">
                  <p className="mb-2 text-xs font-medium">Collection history</p>
                  <div className="overflow-hidden rounded-xl border bg-card">
                    <Table className="text-xs">
                      <TableCaption className="sr-only">
                        Cash collection history for this order
                      </TableCaption>
                      <TableHeader className="bg-muted/45">
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                          <TableHead>Collected at</TableHead>
                          <TableHead>Receipt</TableHead>
                          <TableHead>Recorded at</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {collectionHistory.map((entry) => (
                          <TableRow key={entry.id}>
                            <TableCell>
                              <Badge variant={entry.status === 'recorded' ? 'success' : 'warning'}>
                                {entry.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatMoney(entry.collectedAmount, entry.currency)}
                            </TableCell>
                            <TableCell>{formatDateTime(entry.collectedAt)}</TableCell>
                            <TableCell className="font-mono">
                              {entry.receiptReference ?? 'Not provided'}
                            </TableCell>
                            <TableCell>{formatDateTime(entry.recordedAt)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              ) : null}
            </MerchantSection>
          ) : null}
          <MerchantSection title="Items">
            <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
              <Table className="text-xs">
                <TableCaption className="sr-only">Order line items</TableCaption>
                <TableHeader className="bg-muted/45">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Product</TableHead>
                    <TableHead>Variant</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead className="text-right">In fulfillment</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.productName}</TableCell>
                      <TableCell>{item.variantName}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.fulfilledQuantity}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(item.unitPrice, 'ETB')}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatMoney(item.totalPrice, 'ETB')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </MerchantSection>
          <MerchantSection
            actions={
              canPrepareFulfillment ? (
                <MerchantButton onClick={openFulfillmentDialog} type="button">
                  Prepare fulfillment
                </MerchantButton>
              ) : undefined
            }
            title="Fulfillments"
          >
            {order.fulfillments.length ? <OrderFulfillmentTable order={order} /> : null}
            {!order.fulfillments.length && order.status === 'pending' ? (
              <div className="rounded-xl border border-dashed bg-card p-6">
                <p className="text-sm font-medium">No fulfillments yet.</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Confirm the order before creating a fulfillment. Fulfillment is never created
                  implicitly.
                </p>
              </div>
            ) : null}
            {!order.fulfillments.length && order.status !== 'pending' ? (
              <div className="rounded-xl border border-dashed bg-card p-6">
                <p className="text-sm font-medium">No fulfillments yet.</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {!canFulfill
                    ? 'Your role can view fulfillments but cannot create them.'
                    : ['confirmed', 'in_progress'].includes(order.status)
                      ? 'Create the first fulfillment to begin preparation. Fulfillment is never created implicitly.'
                      : 'This order state does not permit fulfillment creation.'}
                </p>
                {canPrepareFulfillment ? (
                  <MerchantButton className="mt-3" onClick={openFulfillmentDialog} type="button">
                    Prepare fulfillment
                  </MerchantButton>
                ) : null}
              </div>
            ) : null}
            {order.fulfillments.length > 0 && !hasFulfillableRemainder ? (
              <p className="mt-3 text-xs text-muted-foreground">
                All ordered units are committed to non-cancelled fulfillments. Cancel a fulfillment
                before physical outflow to release its quantities back.
              </p>
            ) : null}
          </MerchantSection>
          <MerchantSection title="Timeline">
            {order.timeline.length ? (
              <ol className="space-y-3">
                {order.timeline.map((entry) => (
                  <li key={entry.id} className="border-l pl-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {entry.previousStatus ? (
                        <>
                          <Badge variant={statusVariant(entry.previousStatus)}>
                            {formatStatusLabel(entry.previousStatus)}
                          </Badge>
                          <span className="text-muted-foreground">to</span>
                          <Badge variant={statusVariant(entry.newStatus)}>
                            {formatStatusLabel(entry.newStatus)}
                          </Badge>
                        </>
                      ) : (
                        <>
                          <Badge variant={statusVariant(entry.newStatus)}>
                            {formatStatusLabel(entry.newStatus)}
                          </Badge>
                          <span className="text-xs font-normal text-muted-foreground">
                            initial state
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatDateTime(entry.changedAt)}. Actor type: {entry.actorType}.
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
        </>
      ) : null}
      <GovernanceActionDialog
        open={Boolean(action)}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
        title={action ? (actionCopy[action]?.title ?? 'Order action') : 'Order action'}
        description={action ? (actionCopy[action]?.description ?? '') : ''}
        actionLabel={action ? (actionCopy[action]?.title ?? 'Apply') : 'Apply'}
        destructive={action === 'cancelled'}
        requiredPermission="act:orders"
        scopeItems={[
          { label: 'Order', value: orderId, mono: true },
          { label: 'Current status', value: order?.status ?? 'unknown' },
          { label: 'Target status', value: action ?? '' },
        ]}
        typedConfirmation={
          action === 'cancelled'
            ? {
                expectedText: 'CANCEL ORDER',
                label: 'Type CANCEL ORDER',
                description: 'Cancellation is a high-impact order action.',
              }
            : undefined
        }
        outcome={outcome ?? undefined}
        isSubmitting={mutation.isPending}
        onConfirm={submit}
        confirmDisabled={reason.trim().length < 10}
      >
        {outcome?.status === 'success' && action === 'completed' ? (
          <p className="text-sm">
            The order is finished.{' '}
            <Link to="/orders" className="font-medium text-primary underline underline-offset-4">
              Return to the order list
            </Link>{' '}
            to continue with the next order.
          </p>
        ) : null}
        <Field>
          <FieldLabel className="text-xs font-medium" htmlFor="order-action-reason">
            Reason (shown in the order history)
          </FieldLabel>
          <Textarea
            id="order-action-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
          />
          <FieldDescription>
            Use at least 10 characters. This reason is written to the order timeline.
          </FieldDescription>
        </Field>
      </GovernanceActionDialog>
      <GovernanceActionDialog
        open={fulfillmentDialogOpen}
        onOpenChange={(open) => {
          if (!open) setFulfillmentDialogOpen(false);
        }}
        title="Prepare fulfillment"
        description="Creating a fulfillment sets aside the stock for this order. You cannot prepare more than was ordered, and entries are checked again before they are saved."
        actionLabel="Create fulfillment"
        requiredPermission="act:fulfillment"
        scopeItems={[
          { label: 'Order', value: order?.id ?? '', mono: true },
          { label: 'Order status', value: order?.status ?? 'unknown' },
        ]}
        outcome={fulfillmentOutcome ?? undefined}
        isSubmitting={createFulfillment.isPending}
        onConfirm={submitFulfillment}
        confirmDisabled={!compositionValid || fulfillmentOutcome?.status === 'success'}
      >
        {fulfillmentOutcome?.status === 'success' && createdFulfillmentId ? (
          <p className="text-sm">
            <Link
              to={`/fulfillment/${createdFulfillmentId}`}
              className="font-medium text-primary underline underline-offset-4"
            >
              Open the fulfillment detail
            </Link>{' '}
            to continue picking, packing, and dispatch.
          </p>
        ) : (
          <>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="fulfillment-method">
                Fulfillment method
              </FieldLabel>
              <Select
                value={fulfillmentMethod}
                onValueChange={(value) =>
                  setFulfillmentMethod(value as 'carrier_delivery' | 'in_store_pickup')
                }
              >
                <SelectTrigger id="fulfillment-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="carrier_delivery">Carrier delivery</SelectItem>
                  <SelectItem value="in_store_pickup">In-store pickup</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>
                Carrier delivery supports shipments and tracking. Pickup completes when the customer
                collects.
              </FieldDescription>
            </Field>
            <div className="space-y-2">
              <p className="text-xs font-medium">Composition</p>
              {order?.items.map((item) => {
                const remaining = remainingQuantity(item);
                const quantity = fulfillmentQuantities[item.id] ?? 0;
                return (
                  <div key={item.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{item.productName}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.variantName}. {remaining} of {item.quantity} units remain fulfillable.
                      </p>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      max={remaining}
                      aria-invalid={quantity > remaining || quantity < 0}
                      disabled={createFulfillment.isPending || remaining === 0}
                      className="w-20 text-right tabular-nums"
                      aria-label={`Quantity for ${item.productName}`}
                      value={fulfillmentQuantities[item.id] ?? 0}
                      onChange={(event) =>
                        setFulfillmentQuantities((current) => ({
                          ...current,
                          [item.id]: Number.parseInt(event.target.value, 10) || 0,
                        }))
                      }
                    />
                  </div>
                );
              })}
              {compositionExceedsRemainder ? (
                <FieldDescription>
                  Quantities must be whole numbers within the remaining fulfillable amounts.
                </FieldDescription>
              ) : (
                <FieldDescription>
                  Reduce a line to zero to exclude it. Remaining quantities can be prepared in a
                  later fulfillment.
                </FieldDescription>
              )}
            </div>
          </>
        )}
      </GovernanceActionDialog>
      <GovernanceActionDialog
        open={collectDialogOpen}
        onOpenChange={(open) => {
          if (!open) setCollectDialogOpen(false);
        }}
        title="Record cash collection"
        description="Confirm that the full order total was collected in cash. The amount must equal the order total exactly; partial and overpaid collections are rejected. Collection is a separate record from payment providers."
        actionLabel="Record collection"
        requiredPermission="act:collections"
        scopeItems={[
          { label: 'Order', value: order?.id ?? '', mono: true },
          { label: 'Order status', value: order?.status ?? 'unknown' },
          {
            label: 'Expected amount',
            value: order ? formatMoney(order.totalAmount, order.currency) : 'unknown',
          },
        ]}
        outcome={collectOutcome ?? undefined}
        isSubmitting={recordCollection.isPending}
        onConfirm={submitCollection}
        confirmDisabled={!collectAmount.trim() || collectOutcome?.status === 'success'}
      >
        {collectOutcome?.status !== 'success' ? (
          <>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="collection-amount">
                Collected amount
              </FieldLabel>
              <Input
                id="collection-amount"
                inputMode="decimal"
                aria-describedby="collection-amount-hint"
                value={collectAmount}
                onChange={(event) => setCollectAmount(event.target.value)}
              />
              <FieldDescription id="collection-amount-hint">
                Must equal the order total{' '}
                {order ? formatMoney(order.totalAmount, order.currency) : ''} exactly.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="collection-receipt">
                Receipt reference (optional)
              </FieldLabel>
              <Input
                id="collection-receipt"
                value={collectReceipt}
                onChange={(event) => setCollectReceipt(event.target.value)}
                placeholder="Paper receipt or delivery note number"
              />
            </Field>
          </>
        ) : null}
      </GovernanceActionDialog>
      <GovernanceActionDialog
        open={reverseDialogOpen}
        onOpenChange={(open) => {
          if (!open) setReverseDialogOpen(false);
        }}
        title="Reverse cash collection"
        description="Correct an erroneously recorded collection. The original record is preserved in the audit trail and the payment obligation becomes outstanding again. Reversal is not a customer refund and never restores inventory or erases delivery history."
        actionLabel="Reverse collection"
        requiredPermission="act:reverse-collections"
        typedConfirmation={{
          expectedText: 'REVERSE COLLECTION',
          label: 'Type REVERSE COLLECTION',
          description:
            'Reversal reopens the payment obligation and is preserved in the immutable record.',
        }}
        scopeItems={[
          { label: 'Order', value: order?.id ?? '', mono: true },
          {
            label: 'Collection',
            value: collection
              ? formatMoney(collection.collectedAmount, collection.currency)
              : 'unknown',
          },
          { label: 'Receipt reference', value: collection?.receiptReference ?? 'not provided' },
        ]}
        outcome={reverseOutcome ?? undefined}
        isSubmitting={reverseCollection.isPending}
        onConfirm={submitReversal}
        confirmDisabled={
          reverseReason.trim().length < 10 ||
          !reversePassword ||
          reverseOutcome?.status === 'success'
        }
      >
        {reverseOutcome?.status !== 'success' ? (
          <>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="reversal-reason">
                Reversal reason
              </FieldLabel>
              <Textarea
                id="reversal-reason"
                value={reverseReason}
                onChange={(event) => setReverseReason(event.target.value)}
                rows={4}
              />
              <FieldDescription>
                Use at least 10 characters. This reason is preserved on the immutable record.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="reversal-password">
                Confirm your password
              </FieldLabel>
              <Input
                id="reversal-password"
                type="password"
                autoComplete="current-password"
                value={reversePassword}
                onChange={(event) => setReversePassword(event.target.value)}
              />
              <FieldDescription>Step-up authentication is required for reversal.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel className="text-xs font-medium" htmlFor="reversal-mfa">
                Authenticator code (required when MFA is enabled)
              </FieldLabel>
              <Input
                id="reversal-mfa"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={reverseMfa}
                onChange={(event) => setReverseMfa(event.target.value)}
              />
            </Field>
          </>
        ) : null}
      </GovernanceActionDialog>
    </MerchantPage>
  );
}
