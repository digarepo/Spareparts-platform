/** Controlled workflows for physical in-store sales, reversals, and stock counts. */

import { useCallback, useEffect, useState } from 'react';
import { ulid } from 'ulid';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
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
import { Textarea } from '@spareparts/ui/components/ui/textarea';
import type {
  InventoryStockCountRecord,
  PhysicalInventorySaleRecord,
  RecordInventoryStockCountResponse,
  RecordPhysicalSaleResponse,
} from '@spareparts/contracts/inventory';

import { ApiError } from '../../lib/api';
import { useMerchantAuth } from '../../lib/auth';
import {
  useMerchantInventoryStockCountHistoryQuery,
  useMerchantInventoryStockCountMutation,
  useMerchantPhysicalSaleHistoryQuery,
  useMerchantPhysicalSaleMutation,
  useMerchantPhysicalSaleReversalMutation,
  type MerchantInventoryItem,
} from '../../lib/inventory';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../governance/governance-action-dialog';
import { CopyableId, MerchantButton } from '../page';
import {
  PhysicalSaleHistory,
  PhysicalSalePreview,
  StockCountPreview,
} from './physical-inventory-panels';

function networkAwareFailure(
  error: unknown,
  options: {
    title: string;
    permissionDescription: string;
    conflictSuffix: string;
    networkDescription: string;
    fallbackDescription: string;
  },
): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return {
        status: 'error',
        title: options.title,
        description: options.networkDescription,
        correlationId: error.correlationId,
      };
    }
    return {
      status: 'error',
      title: options.title,
      description:
        error.status === 403
          ? options.permissionDescription
          : error.status === 409
            ? `The request conflicts with current inventory or operation evidence. Review current stock and movement history before retrying. ${options.conflictSuffix}`
            : options.fallbackDescription,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: options.title,
    description: options.fallbackDescription,
  };
}

function browserOfflineError(): ApiError {
  return new ApiError({
    status: 0,
    code: 'NETWORK_ERROR',
    message: 'The API is unreachable.',
  });
}

function browserIsOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

const operationIdPattern = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Parses quantity input without truncating decimal or otherwise non-integer text. */
export function parseWholeQuantityInput(value: string): number {
  const normalized = value.trim();
  return /^\d+$/.test(normalized) ? Number.parseInt(normalized, 10) : Number.NaN;
}

type OperationStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

/** Reads or creates the durable retry identity for one operator operation draft. */
export function resolvePersistentOperationId(
  storage: OperationStorage,
  key: string,
  createId: () => string = ulid,
): string {
  try {
    const existing = storage.getItem(key);
    if (existing && operationIdPattern.test(existing)) return existing;
    const created = createId();
    storage.setItem(key, created);
    return created;
  } catch {
    return createId();
  }
}

/** Clears retry identity only after the server confirms the operation outcome. */
export function clearPersistentOperationId(storage: OperationStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Storage may be unavailable in hardened or private browsing contexts.
  }
}

function usePersistentOperationId(kind: string, targetId: string) {
  const { state } = useMerchantAuth();
  const actorScope =
    state.status === 'authenticated'
      ? `${state.user.tenantId ?? 'tenant'}:${state.user.accountId}`
      : 'unauthenticated';
  const storageKey = `spareparts:merchant:physical-inventory-operation:${kind}:${actorScope}:${targetId}`;
  const readOperationId = useCallback(
    () =>
      typeof window === 'undefined'
        ? ulid()
        : resolvePersistentOperationId(window.localStorage, storageKey),
    [storageKey],
  );
  const [operationId, setOperationId] = useState(readOperationId);

  useEffect(() => {
    setOperationId(readOperationId());
  }, [readOperationId]);

  const clearOperationId = useCallback(() => {
    if (typeof window !== 'undefined') {
      clearPersistentOperationId(window.localStorage, storageKey);
    }
  }, [storageKey]);
  const startNewOperationId = useCallback(() => {
    const nextOperationId = ulid();
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(storageKey, nextOperationId);
      } catch {
        // Storage may be unavailable in hardened or private browsing contexts.
      }
    }
    setOperationId(nextOperationId);
  }, [storageKey]);

  return { clearOperationId, operationId, startNewOperationId };
}

/** Recognizes only operation-identity conflicts, leaving stock-state conflicts retryable. */
export function isPhysicalOperationConflictError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 409) return false;
  const details = error.details;
  if (!details || typeof details !== 'object') return false;
  if ((details as { reason?: unknown }).reason === 'operation_id_conflict') return true;
  const envelopeError = (details as { error?: unknown }).error;
  if (!envelopeError || typeof envelopeError !== 'object') return false;
  const apiDetails = (envelopeError as { details?: unknown }).details;
  return (
    !!apiDetails &&
    typeof apiDetails === 'object' &&
    (apiDetails as { reason?: unknown }).reason === 'operation_id_conflict'
  );
}

function OperationRetryGuidance() {
  return (
    <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      The operation identity stays in this browser until a confirmed response. If power or
      connectivity fails, reopen this action and retry with the same details.
    </p>
  );
}

/** Offers an explicit escape from conflicting operation evidence without silently discarding retry identity. */
function OperationConflictRecovery({
  actionLabel,
  onStartNewOperation,
}: {
  actionLabel: string;
  onStartNewOperation: () => void;
}) {
  return (
    <section className="rounded-lg border border-warning/30 bg-warning/10 p-3" role="alert">
      <h3 className="text-xs font-semibold">Operation identity already has different evidence</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Review the movement history and current stock before continuing. Starting a new operation is
        appropriate only after confirming whether the original submission was recorded; otherwise a
        second stock effect may occur.
      </p>
      <MerchantButton
        className="mt-3"
        onClick={onStartNewOperation}
        type="button"
        variant="outline"
      >
        {actionLabel}
      </MerchantButton>
    </section>
  );
}

/** Normalizes physical-sale failure without ever implying an unconfirmed success. */
export function physicalSaleFailure(error: unknown): GovernanceActionOutcome {
  return networkAwareFailure(error, {
    title: 'Sale not confirmed',
    permissionDescription: 'Your account does not have the required inventory action permission.',
    conflictSuffix: 'No additional stock change should be assumed.',
    networkDescription:
      'The sale request did not receive a successful response. No successful sale should be assumed. Retry this form so the same operation identity is reused safely.',
    fallbackDescription:
      'The sale could not be confirmed. No successful sale should be assumed. Retry this form so the same operation identity is reused safely.',
  });
}

/** Builds the truthful success outcome for a new or replayed physical sale. */
export function physicalSaleSuccessOutcome(
  result: RecordPhysicalSaleResponse,
): GovernanceActionOutcome {
  return {
    status: 'success',
    title: result.duplicate ? 'Sale already recorded' : 'In-store sale recorded',
    description: result.duplicate
      ? `The repeated submission returned the original movement. Available stock is ${result.quantities.available.toLocaleString()}.`
      : `Stock was reduced once. Available stock is now ${result.quantities.available.toLocaleString()}.`,
    auditReference: result.auditReference,
    correlationId: result.correlationReference,
  };
}

function physicalSaleReversalFailure(error: unknown): GovernanceActionOutcome {
  return networkAwareFailure(error, {
    title: 'Reversal not confirmed',
    permissionDescription: 'Your account does not have the required inventory action permission.',
    conflictSuffix: 'No additional reversal should be assumed.',
    networkDescription:
      'The reversal request did not receive a successful response. No completed reversal should be assumed. Retry this form so the same operation identity is reused safely.',
    fallbackDescription:
      'The reversal could not be confirmed. No completed reversal should be assumed. Retry this form so the same operation identity is reused safely.',
  });
}

function physicalSaleReversalSuccessOutcome(
  result: RecordPhysicalSaleResponse,
): GovernanceActionOutcome {
  return {
    status: 'success',
    title: result.duplicate ? 'Reversal already recorded' : 'Sale reversed',
    description: result.duplicate
      ? `The repeated reversal returned the original compensating movement. Available stock is ${result.quantities.available.toLocaleString()}.`
      : `A linked compensating movement restored the sold quantity once. Available stock is now ${result.quantities.available.toLocaleString()}.`,
    auditReference: result.auditReference,
    correlationId: result.correlationReference,
  };
}

/** Normalizes stock-count failure without implying that evidence or quantity changed. */
export function stockCountFailure(error: unknown): GovernanceActionOutcome {
  return networkAwareFailure(error, {
    title: 'Stock count not confirmed',
    permissionDescription: 'Your account does not have the required inventory action permission.',
    conflictSuffix: 'No additional count should be assumed.',
    networkDescription:
      'The count request did not receive a successful response. No completed count should be assumed. Retry this form so the same operation identity is reused safely.',
    fallbackDescription:
      'The count could not be confirmed. No completed count should be assumed. Retry this form so the same operation identity is reused safely.',
  });
}

/** Builds the truthful success outcome for a new or replayed physical stock count. */
export function stockCountSuccessOutcome(
  result: RecordInventoryStockCountResponse,
): GovernanceActionOutcome {
  return {
    status: 'success',
    title: result.duplicate ? 'Stock count already recorded' : 'Stock count recorded',
    description:
      `The count evidence did not change stock. Discrepancy is ${result.count.discrepancy.toLocaleString()} ` +
      `and committed shortfall is ${result.count.committedShortfall.toLocaleString()}.`,
    auditReference: result.auditReference,
    correlationId: result.correlationReference,
  };
}

/** Records one immediate walk-in sale and exposes recent physical movement evidence. */
export function PhysicalSaleWorkflowDialog({
  item,
  open,
  onOpenChange,
  onReverseSale,
}: {
  item: MerchantInventoryItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReverseSale: (sale: PhysicalInventorySaleRecord) => void;
}) {
  const { clearOperationId, operationId, startNewOperationId } = usePersistentOperationId(
    'physical-sale',
    item.catalogVariantId,
  );
  const [operationConflict, setOperationConflict] = useState(false);
  const [quantityInput, setQuantityInput] = useState('1');
  const [channel, setChannel] = useState<'walk_in'>('walk_in');
  const [referenceInput, setReferenceInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const saleMutation = useMerchantPhysicalSaleMutation();
  const historyQuery = useMerchantPhysicalSaleHistoryQuery(item.catalogVariantId, 8);

  const quantity = parseWholeQuantityInput(quantityInput);
  const quantityIsValid = Number.isInteger(quantity) && quantity > 0 && quantity <= 10000;
  const availableAfterSale = quantityIsValid
    ? item.quantities.available - quantity
    : item.quantities.available;
  const saleValid = quantityIsValid && availableAfterSale >= 0;

  function confirmSale() {
    if (!saleValid) return;
    if (browserIsOffline()) {
      setOutcome(physicalSaleFailure(browserOfflineError()));
      return;
    }
    saleMutation.mutate(
      {
        catalogVariantId: item.catalogVariantId,
        operationId,
        quantity,
        channel,
        reference: referenceInput.trim() || undefined,
      },
      {
        onSuccess: (result) => {
          clearOperationId();
          setOutcome(physicalSaleSuccessOutcome(result));
        },
        onError: (error) => {
          setOutcome(physicalSaleFailure(error));
          setOperationConflict(isPhysicalOperationConflictError(error));
        },
      },
    );
  }

  function startNewSaleOperation() {
    startNewOperationId();
    setOperationConflict(false);
    setOutcome(null);
    saleMutation.reset();
  }

  return (
    <GovernanceActionDialog
      actionLabel="Record sale"
      confirmDisabled={!saleValid || operationConflict}
      description="Record a completed walk-in sale. This records inventory evidence only and never creates a marketplace order, payment, invoice, or POS tender record."
      isSubmitting={saleMutation.isPending}
      layout="columns"
      onConfirm={confirmSale}
      onOpenChange={onOpenChange}
      open={open}
      outcome={outcome}
      pendingLabel="Recording sale…"
      requiredPermission="act:inventory"
      scopeItems={[
        { label: 'Product', value: item.productName },
        { label: 'Variant', value: item.variantName },
        { label: 'SKU', value: item.sku, mono: true },
        { label: 'Current available', value: item.quantities.available.toLocaleString() },
        {
          label: 'Operation identity',
          value: <CopyableId value={operationId} label="sale operation identity" />,
        },
      ]}
      title="Record in-store sale"
    >
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field className="grid gap-2">
            <FieldLabel className="text-xs font-medium" htmlFor="physical-sale-quantity">
              Quantity
            </FieldLabel>
            <Input
              className="h-11 sm:h-7"
              disabled={saleMutation.isPending || outcome?.status === 'success'}
              id="physical-sale-quantity"
              inputMode="numeric"
              max="10000"
              min="1"
              onChange={(event) => setQuantityInput(event.target.value)}
              placeholder="Quantity"
              type="number"
              value={quantityInput}
            />
            <FieldDescription>Only completed walk-in sales belong here.</FieldDescription>
          </Field>
          <Field className="grid gap-2">
            <FieldLabel className="text-xs font-medium" htmlFor="physical-sale-channel">
              Sale channel
            </FieldLabel>
            <Select
              disabled={saleMutation.isPending || outcome?.status === 'success'}
              value={channel}
              onValueChange={(value) => setChannel(value as 'walk_in')}
            >
              <SelectTrigger className="min-h-11 w-full sm:min-h-7" id="physical-sale-channel">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="walk_in">Walk-in sale completed now</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>
              Telephone orders awaiting collection are not final sales.
            </FieldDescription>
          </Field>
        </div>
        <Field className="grid gap-2">
          <FieldLabel className="text-xs font-medium" htmlFor="physical-sale-reference">
            Counter reference
          </FieldLabel>
          <Input
            className="h-11 sm:h-7"
            disabled={saleMutation.isPending || outcome?.status === 'success'}
            id="physical-sale-reference"
            maxLength={120}
            onChange={(event) => setReferenceInput(event.target.value)}
            placeholder="Optional receipt or counter reference"
            value={referenceInput}
          />
        </Field>
        <OperationRetryGuidance />
        {operationConflict ? (
          <OperationConflictRecovery
            actionLabel="Start new sale operation"
            onStartNewOperation={startNewSaleOperation}
          />
        ) : null}
        <PhysicalSalePreview
          available={item.quantities.available}
          quantity={quantity}
          quantityIsValid={quantityIsValid}
        />
        {historyQuery.isPending ? (
          <p className="rounded-lg border p-3 text-xs text-muted-foreground">
            Loading recent physical sale movements…
          </p>
        ) : historyQuery.isError ? (
          <p className="rounded-lg border p-3 text-xs text-muted-foreground" role="alert">
            Recent movement history could not be verified. The sale action remains available, but
            review history before relying on it.
          </p>
        ) : (
          <PhysicalSaleHistory
            items={historyQuery.data?.items ?? []}
            onReverseSale={onReverseSale}
          />
        )}
      </div>
    </GovernanceActionDialog>
  );
}

/** Records an authorized linked compensating movement for a completed physical sale. */
export function PhysicalSaleReversalDialog({
  sale,
  open,
  onOpenChange,
}: {
  sale: PhysicalInventorySaleRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { clearOperationId, operationId, startNewOperationId } = usePersistentOperationId(
    'physical-sale-reversal',
    sale.id,
  );
  const [operationConflict, setOperationConflict] = useState(false);
  const [reasonInput, setReasonInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const reversalMutation = useMerchantPhysicalSaleReversalMutation();
  const reversalValid = reasonInput.trim().length >= 10 && reasonInput.trim().length <= 500;

  function confirmReversal() {
    if (!reversalValid) return;
    if (browserIsOffline()) {
      setOutcome(physicalSaleReversalFailure(browserOfflineError()));
      return;
    }
    reversalMutation.mutate(
      {
        saleMovementId: sale.id,
        operationId,
        reason: reasonInput.trim(),
      },
      {
        onSuccess: (result) => {
          clearOperationId();
          setOutcome(physicalSaleReversalSuccessOutcome(result));
        },
        onError: (error) => {
          setOutcome(physicalSaleReversalFailure(error));
          setOperationConflict(isPhysicalOperationConflictError(error));
        },
      },
    );
  }

  function startNewReversalOperation() {
    startNewOperationId();
    setOperationConflict(false);
    setOutcome(null);
    reversalMutation.reset();
  }

  return (
    <GovernanceActionDialog
      actionLabel="Reverse sale"
      confirmDisabled={!reversalValid || operationConflict}
      description="Record a linked compensating movement for this completed sale. The original sale evidence remains visible and cannot be reversed twice."
      destructive
      isSubmitting={reversalMutation.isPending}
      layout="columns"
      onConfirm={confirmReversal}
      onOpenChange={onOpenChange}
      open={open}
      outcome={outcome}
      pendingLabel="Reversing sale…"
      requiredPermission="act:inventory"
      scopeItems={[
        { label: 'Product', value: sale.productName },
        { label: 'Variant', value: sale.variantName },
        { label: 'SKU', value: sale.sku, mono: true },
        { label: 'Sale quantity', value: sale.quantity.toLocaleString() },
        {
          label: 'Original movement',
          value: <CopyableId value={sale.id} label="original sale movement" />,
        },
        {
          label: 'Reversal operation',
          value: <CopyableId value={operationId} label="reversal operation identity" />,
        },
      ]}
      title="Reverse in-store sale"
    >
      <div className="grid gap-3">
        <OperationRetryGuidance />
        {operationConflict ? (
          <OperationConflictRecovery
            actionLabel="Start new reversal operation"
            onStartNewOperation={startNewReversalOperation}
          />
        ) : null}
        <Field className="grid gap-2">
          <FieldLabel className="text-xs font-medium" htmlFor="physical-sale-reversal-reason">
            Reversal reason
          </FieldLabel>
          <Textarea
            disabled={reversalMutation.isPending || outcome?.status === 'success'}
            id="physical-sale-reversal-reason"
            maxLength={500}
            onChange={(event) => setReasonInput(event.target.value)}
            placeholder="Explain why this sale must be corrected"
            rows={4}
            value={reasonInput}
          />
          <FieldDescription>
            Required. Use at least 10 characters. This reason is stored with the compensating
            movement.
          </FieldDescription>
        </Field>
      </div>
    </GovernanceActionDialog>
  );
}

function StockCountHistory({ items }: { items: readonly InventoryStockCountRecord[] }) {
  return (
    <section aria-label="Recent physical counts" className="rounded-lg border p-3">
      <div className="mb-3">
        <h3 className="text-xs font-semibold">Recent physical counts</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Counts are verification evidence and do not change quantity authority.
        </p>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No physical counts have been recorded for this variant.
        </p>
      ) : (
        <ol className="space-y-2">
          {items.map((count) => (
            <li className="rounded-md border bg-background p-2" key={count.id}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-medium">
                  Counted {count.countedQuantity.toLocaleString()}
                </p>
                <Badge
                  variant={
                    count.committedShortfall > 0
                      ? 'destructive'
                      : count.discrepancy === 0
                        ? 'success'
                        : 'warning'
                  }
                >
                  {count.discrepancy === 0
                    ? 'Matches system'
                    : `Discrepancy ${count.discrepancy.toLocaleString()}`}
                </Badge>
                {count.committedShortfall > 0 ? (
                  <Badge variant="destructive">
                    Shortfall {count.committedShortfall.toLocaleString()}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                <ActivityTimestamp value={count.createdAt} />
              </p>
              <div className="mt-1 text-xs text-muted-foreground">
                Operation <CopyableId value={count.operationId} label="count operation" />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Records append-only physical verification evidence and exposes discrepancy guidance. */
export function InventoryStockCountDialog({
  item,
  open,
  onOpenChange,
  onAdjustStock,
  onMarkNotSellable,
}: {
  item: MerchantInventoryItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdjustStock: (item: MerchantInventoryItem, count: InventoryStockCountRecord) => void;
  onMarkNotSellable: (item: MerchantInventoryItem, count: InventoryStockCountRecord) => void;
}) {
  const { clearOperationId, operationId, startNewOperationId } = usePersistentOperationId(
    'inventory-stock-count',
    item.catalogVariantId,
  );
  const [operationConflict, setOperationConflict] = useState(false);
  const [countedInput, setCountedInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [recordedCount, setRecordedCount] = useState<InventoryStockCountRecord | null>(null);
  const countMutation = useMerchantInventoryStockCountMutation();
  const historyQuery = useMerchantInventoryStockCountHistoryQuery(item.catalogVariantId, 5);

  const countedQuantity = parseWholeQuantityInput(countedInput);
  const quantityIsValid =
    Number.isInteger(countedQuantity) && countedQuantity >= 0 && countedQuantity <= 1000000;
  const countValid = quantityIsValid;

  function confirmCount() {
    if (!countValid) return;
    if (browserIsOffline()) {
      setOutcome(stockCountFailure(browserOfflineError()));
      return;
    }
    countMutation.mutate(
      {
        catalogVariantId: item.catalogVariantId,
        operationId,
        countedQuantity,
        notes: notesInput.trim() || undefined,
      },
      {
        onSuccess: (result) => {
          clearOperationId();
          setRecordedCount(result.count);
          setOutcome(stockCountSuccessOutcome(result));
        },
        onError: (error) => {
          setOutcome(stockCountFailure(error));
          setOperationConflict(isPhysicalOperationConflictError(error));
        },
      },
    );
  }

  function startNewCountOperation() {
    startNewOperationId();
    setOperationConflict(false);
    setOutcome(null);
    countMutation.reset();
  }

  const lastVerification = item.physicalVerification;
  const showUncertainAction =
    outcome?.status === 'success' &&
    item.status.isSellable &&
    recordedCount !== null &&
    (recordedCount.discrepancy !== 0 || recordedCount.committedShortfall > 0);

  return (
    <GovernanceActionDialog
      actionLabel="Record count"
      confirmDisabled={!countValid || operationConflict}
      description="Record what is physically present. This does not change stock. Investigate differences and use the existing adjustment control when the correction is known."
      isSubmitting={countMutation.isPending}
      layout="columns"
      onConfirm={confirmCount}
      onOpenChange={onOpenChange}
      open={open}
      outcome={outcome}
      pendingLabel="Recording count…"
      requiredPermission="act:inventory"
      scopeItems={[
        { label: 'Product', value: item.productName },
        { label: 'Variant', value: item.variantName },
        { label: 'SKU', value: item.sku, mono: true },
        { label: 'System on hand', value: item.quantities.onHand.toLocaleString() },
        {
          label: 'Last physical verification',
          value: lastVerification.lastVerifiedAt ? (
            <ActivityTimestamp value={lastVerification.lastVerifiedAt} />
          ) : (
            'Never recorded'
          ),
        },
        {
          label: 'Count operation',
          value: <CopyableId value={operationId} label="count operation identity" />,
        },
      ]}
      title="Record stock count"
    >
      <div className="grid gap-3">
        <Field className="grid gap-2">
          <FieldLabel className="text-xs font-medium" htmlFor="inventory-counted-quantity">
            Counted quantity
          </FieldLabel>
          <Input
            className="h-11 sm:h-7"
            disabled={countMutation.isPending || outcome?.status === 'success'}
            id="inventory-counted-quantity"
            inputMode="numeric"
            max="1000000"
            min="0"
            onChange={(event) => setCountedInput(event.target.value)}
            placeholder="Physical quantity present"
            type="number"
            value={countedInput}
          />
          <FieldDescription>
            Count every physically present unit, including units needed for buyer commitments.
          </FieldDescription>
        </Field>
        <Field className="grid gap-2">
          <FieldLabel className="text-xs font-medium" htmlFor="inventory-count-notes">
            Notes
          </FieldLabel>
          <Textarea
            disabled={countMutation.isPending || outcome?.status === 'success'}
            id="inventory-count-notes"
            maxLength={500}
            onChange={(event) => setNotesInput(event.target.value)}
            placeholder="Optional count note"
            rows={3}
            value={notesInput}
          />
        </Field>
        <OperationRetryGuidance />
        {operationConflict ? (
          <OperationConflictRecovery
            actionLabel="Start new count operation"
            onStartNewOperation={startNewCountOperation}
          />
        ) : null}
        <StockCountPreview
          allocated={item.quantities.allocated}
          countedQuantity={countedQuantity}
          onHand={item.quantities.onHand}
          quantityIsValid={quantityIsValid}
          reserved={item.quantities.reserved}
        />
        {showUncertainAction && recordedCount ? (
          <section className="rounded-lg border border-warning/30 bg-warning/10 p-3">
            <h3 className="text-xs font-semibold">Count uncertainty needs a decision</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              If the physical count is uncertain, make the listing unavailable before further
              purchase attempts.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              {recordedCount.discrepancy !== 0 ? (
                <MerchantButton
                  onClick={() => onAdjustStock(item, recordedCount)}
                  type="button"
                  variant="outline"
                >
                  Open stock adjustment
                </MerchantButton>
              ) : null}
              <MerchantButton
                onClick={() => onMarkNotSellable(item, recordedCount)}
                type="button"
                variant="outline"
              >
                Mark listing not sellable
              </MerchantButton>
            </div>
          </section>
        ) : null}
        {historyQuery.isPending ? (
          <p className="rounded-lg border p-3 text-xs text-muted-foreground">
            Loading recent physical counts…
          </p>
        ) : historyQuery.isError ? (
          <p className="rounded-lg border p-3 text-xs text-muted-foreground" role="alert">
            Recent count history could not be verified.
          </p>
        ) : (
          <StockCountHistory items={historyQuery.data?.items ?? []} />
        )}
      </div>
    </GovernanceActionDialog>
  );
}
