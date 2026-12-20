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

export function meta() {
  return getMerchantRouteMeta('order-detail');
}

export default function OrderDetailRoute() {
  const { orderId = '' } = useParams();
  const query = useMerchantOrderQuery(orderId);
  const mutation = useMerchantOrderTransitionMutation(orderId);
  const { state } = useMerchantAuth();
  const [action, setAction] = useState<'confirmed' | 'cancelled' | null>(null);
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const order = query.data;
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'orders');
  const canConfirm = order?.status === 'pending';
  const canCancel = Boolean(
    order && ['pending', 'confirmed', 'in_progress'].includes(order.status),
  );

  function submit() {
    if (!action || reason.trim().length < 10) return;
    mutation.mutate(
      { targetStatus: action, reason: reason.trim() },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: action === 'confirmed' ? 'Order confirmed' : 'Order cancelled',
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
              <DetailItem label="Items subtotal" value={formatMoney(order.subtotalAmount, 'ETB')} />
              <DetailItem
                label={order.vatIncluded ? 'Included VAT' : 'VAT'}
                value={formatMoney(order.taxAmount, 'ETB')}
              />
              <DetailItem label="Delivery" value={formatMoney(order.shippingAmount, 'ETB')} />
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
              <DetailItem label="Items" value={String(order.totalItems)} />
            </dl>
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
        title={action === 'confirmed' ? 'Confirm order' : 'Cancel order'}
        description={
          action === 'confirmed'
            ? 'Confirming accepts this order for operational handling.'
            : 'Cancellation is bounded, releases active inventory reservations, and cannot be assumed reversible.'
        }
        actionLabel={action === 'confirmed' ? 'Confirm order' : 'Cancel order'}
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
    </MerchantPage>
  );
}
