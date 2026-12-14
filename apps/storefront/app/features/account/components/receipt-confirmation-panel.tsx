import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { Button } from '@spareparts/ui/components/ui/button';
import { Field, FieldError, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import { confirmOrderReceipt } from '../../../lib/customer/order-access';
import { ApiError, normalizeApiError } from '../../../lib/api';
import type { OrderTrackingView } from '../../../lib/contracts/tracking.views';
import { formatDateTime } from '../../../lib/format';
import { queryKeys } from '../../../lib/query';

/**
 * Buyer receipt confirmation (Phase 7 escrow-release signal).
 *
 * @remarks
 * - **Authority:** the server re-validates complete fulfillment and delivery
 *   evidence before recording anything; this panel only expresses buyer
 *   intent. A 409 means the seller handover is not complete and nothing
 *   was recorded.
 * - **Finality:** the confirmation is immutable and releases payment to the
 *   seller under platform escrow policy, so the action requires an explicit
 *   second step and states its consequences honestly.
 * - **Access:** guests confirm through the same possession token that owns
 *   the checkout; signed-in customers through their session cookie.
 */
export function ReceiptConfirmationPanel({
  orderId,
  tracking,
  isAuthenticated,
  customerKey,
}: {
  orderId: string;
  tracking: OrderTrackingView;
  isAuthenticated: boolean;
  customerKey: string;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      confirmOrderReceipt({
        orderId,
        isAuthenticated,
        note: note.trim() ? note.trim() : undefined,
      }),
    onSuccess: () => {
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.order(customerKey, orderId) });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.orderTracking(customerKey, orderId),
      });
    },
  });

  if (tracking.receiptConfirmation) {
    return (
      <div className="rounded-lg border border-success/30 bg-success/10 px-4 py-3">
        <p className="text-sm font-medium text-foreground">Receipt confirmed</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          You confirmed on{' '}
          <time dateTime={tracking.receiptConfirmation.confirmedAt}>
            {formatDateTime(tracking.receiptConfirmation.confirmedAt)}
          </time>
          {tracking.receiptConfirmation.note
            ? ` with the note "${tracking.receiptConfirmation.note}"`
            : ''}
          . This confirmation is final and payment was released to the seller.
        </p>
      </div>
    );
  }

  const activeFulfillments = tracking.fulfillments.filter((f) => f.status !== 'cancelled');
  const hasDeliveryEvidence =
    tracking.shipments.some((s) => s.status === 'delivered' && s.deliveryConfirmation) ||
    activeFulfillments.some((f) => f.method === 'in_store_pickup' && f.status === 'completed');

  if (activeFulfillments.length === 0) {
    return null;
  }

  if (!hasDeliveryEvidence) {
    return (
      <p className="text-xs text-muted-foreground">
        Once everything is delivered or handed over, you can confirm receipt here. Confirming
        releases payment to the seller.
      </p>
    );
  }

  // A 409 is the honest server refusal: fulfillment or handover evidence is
  // incomplete and nothing was recorded. Other failures are retryable.
  const errorMessage = mutation.error
    ? mutation.error instanceof ApiError && mutation.error.status === 409
      ? 'The seller has not finished the delivery or pickup handover yet, so receipt cannot be confirmed. Nothing was recorded.'
      : normalizeApiError(mutation.error).message
    : null;

  return (
    <div className="rounded-lg border border-border px-4 py-3">
      <p className="text-sm font-medium text-foreground">Confirm you received this order</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Confirming tells the platform the order reached you and releases payment to the seller. This
        step is final and cannot be undone. If something is wrong, contact the seller before
        confirming.
      </p>
      {confirming ? (
        <div className="mt-3 flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor={`receipt-note-${orderId}`} className="text-xs">
              Note for the record (optional)
            </FieldLabel>
            <Textarea
              id={`receipt-note-${orderId}`}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Everything arrived as expected"
              disabled={mutation.isPending}
            />
          </Field>
          {mutation.isError ? (
            <FieldError className="text-xs text-destructive">
              {errorMessage ??
                'Receipt could not be confirmed yet. The seller may not have finished the handover.'}
            </FieldError>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              className="min-h-11 sm:min-h-10"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending ? 'Confirming…' : 'Yes, I received everything'}
            </Button>
            <Button
              variant="outline"
              className="min-h-11 sm:min-h-10"
              disabled={mutation.isPending}
              onClick={() => {
                setConfirming(false);
                mutation.reset();
              }}
            >
              Not yet
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="outline"
          className="mt-3 min-h-11 sm:min-h-10"
          onClick={() => setConfirming(true)}
        >
          Confirm receipt
        </Button>
      )}
    </div>
  );
}
