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
import { formatDateTime, formatMoney } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import { formatStatusLabel, statusVariant } from '../lib/status';
import { useMerchantOrderQuery, useMerchantOrderTransitionMutation } from '../lib/orders';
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
  const order = query.data;
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'orders');
  const canFulfill =
    state.status === 'authenticated' && can(state.user.permissions, 'act', 'fulfillment');
  const canConfirm = order?.status === 'pending';
  const canCancel = Boolean(
    order && ['pending', 'confirmed', 'in_progress'].includes(order.status),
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
      <MerchantPageHeader
        title="Order detail"
        description="Tenant-scoped order lines, operational state, payment outcome, and timeline."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
        actions={
          order ? (
            <>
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
            </>
          ) : undefined
        }
      />
      {query.isPending && !order ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading order detail.
        </div>
      ) : null}
      {query.isError ? (
        <p role="alert">Order detail is unavailable. Unverified information is not shown.</p>
      ) : null}
      {order ? (
        <>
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
          <MerchantSection title="Financial breakdown">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem
                label="Merchandise subtotal"
                value={formatMoney(order.subtotalAmount, order.currency)}
              />
              <DetailItem
                label={order.vatIncluded ? 'VAT included in subtotal' : 'VAT added'}
                value={formatMoney(order.taxAmount, order.currency)}
              />
              <DetailItem
                label="Delivery fee"
                value={formatMoney(order.shippingAmount, order.currency)}
              />
              <DetailItem
                label="Order total"
                value={formatMoney(order.totalAmount, order.currency)}
              />
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              {order.vatIncluded
                ? 'Catalog prices are VAT-inclusive: the VAT amount is already contained in the merchandise subtotal. The total is subtotal plus delivery fee.'
                : 'Prices are VAT-exclusive: the total is subtotal plus VAT plus delivery fee.'}
            </p>
          </MerchantSection>
          <MerchantSection title="Items">
            <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
              <Table className="text-xs">
                <TableCaption className="sr-only">Order line items</TableCaption>
                <TableHeader className="bg-muted/45">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Product</TableHead>
                    <TableHead>Variant</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead className="text-right">Fulfilled</TableHead>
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
        <Field>
          <FieldLabel className="text-xs font-medium" htmlFor="order-action-reason">
            Governance reason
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
        description="Creating a fulfillment converts the selected stock backing from reserved to allocated. Composition cannot exceed ordered quantities and is validated again server-side."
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
    </MerchantPage>
  );
}
