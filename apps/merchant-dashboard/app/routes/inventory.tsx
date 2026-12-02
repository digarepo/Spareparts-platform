/** Tenant inventory list and governed stock adjustment route. */

import { useState } from 'react';
import type { PaginationState } from '@tanstack/react-table';
import { RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Badge, FieldDescription, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from '@spareparts/ui';
import type { Route } from './+types/inventory';
import { MerchantFilterBar } from '../components/filter-bar';
import { GovernanceActionDialog, type GovernanceActionOutcome } from '../components/governance/governance-action-dialog';
import { MerchantInventoryListTable } from '../components/inventory';
import { MerchantButton, MerchantLastRefreshed, MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import {
  defaultMerchantInventoryPageSize,
  merchantInventoryListQueryOptions,
  parseMerchantInventoryListSearchParams,
  useMerchantInventoryAdjustmentMutation,
  useMerchantInventoryListQuery,
  type MerchantInventoryItem,
} from '../lib/inventory';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

const reasonCodes = [
  ['restock', 'Restock'],
  ['correction', 'Count correction'],
  ['damage', 'Damaged stock'],
  ['shrinkage', 'Shrinkage'],
  ['return', 'Customer return'],
] as const;
type ReasonCode = (typeof reasonCodes)[number][0];

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('inventory');
}

export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantInventoryListSearchParams(searchParams);
  return { warmup: [merchantInventoryListQueryOptions({ page: state.pageIndex + 1, pageSize: state.pageSize, search: state.search })] };
});

function adjustmentFailure(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    return {
      status: 'error',
      title: 'Adjustment failed',
      description: error.status === 403
        ? 'Your account does not have the required inventory action permission.'
        : error.status === 409
          ? `${error.message} No stock was changed.`
          : 'The inventory adjustment could not be completed. No stock change should be assumed.',
      correlationId: error.correlationId,
    };
  }
  return { status: 'error', title: 'Adjustment failed', description: 'The request could not be completed. No stock change should be assumed.' };
}

export default function InventoryRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseMerchantInventoryListSearchParams(searchParams);
  const inventoryQuery = useMerchantInventoryListQuery({ page: listState.pageIndex + 1, pageSize: listState.pageSize, search: listState.search });
  const adjustmentMutation = useMerchantInventoryAdjustmentMutation();
  const { state: authState } = useMerchantAuth();
  const [selectedItem, setSelectedItem] = useState<MerchantInventoryItem | null>(null);
  const [adjustmentType, setAdjustmentType] = useState<'increase' | 'decrease'>('increase');
  const [quantityInput, setQuantityInput] = useState('');
  const [reasonCode, setReasonCode] = useState<ReasonCode>('restock');
  const [reasonInput, setReasonInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const degradation = evaluateAdminDataDegradation(inventoryQuery.isError ? inventoryQuery.error : undefined, Boolean(inventoryQuery.data));
  const hasInventoryPermission = authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'inventory');
  const canAdjust = hasInventoryPermission && degradation.mode === 'none';
  const quantity = Number.parseInt(quantityInput, 10);
  const adjustmentValid = Boolean(selectedItem) && Number.isInteger(quantity) && quantity > 0 && reasonInput.trim().length >= 3;

  function updatePagination(pagination: PaginationState) {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== defaultMerchantInventoryPageSize) next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  }

  function openAdjustment(item: MerchantInventoryItem) {
    setSelectedItem(item);
    setAdjustmentType('increase');
    setQuantityInput('');
    setReasonCode('restock');
    setReasonInput('');
    setNotesInput('');
    setOutcome(null);
    adjustmentMutation.reset();
  }

  function closeAdjustment(open: boolean) {
    if (open) return;
    setSelectedItem(null);
    setOutcome(null);
    adjustmentMutation.reset();
  }

  function confirmAdjustment() {
    if (!selectedItem || !adjustmentValid) return;
    adjustmentMutation.mutate({
      catalogVariantId: selectedItem.catalogVariantId,
      adjustmentType,
      quantity,
      reason: `${reasonCode}: ${reasonInput.trim()}`,
      reasonCode,
      notes: notesInput.trim() || undefined,
    }, {
      onSuccess: (result) => setOutcome({
        status: 'success',
        title: 'Inventory adjusted',
        description: `Available stock is now ${result.quantities.available.toLocaleString()} for ${selectedItem.sku}.`,
        auditReference: result.auditReference,
        correlationId: result.correlationReference,
      }),
      onError: (error) => setOutcome(adjustmentFailure(error)),
    });
  }

  return (
    <MerchantPage>
      <MerchantPageHeader
        eyebrow="Operations"
        title="Inventory"
        description="Track stock controlled by your store and record explicit quantity adjustments."
        metadata={<><Badge variant="secondary">Store scope</Badge><MerchantLastRefreshed refreshedAt={inventoryQuery.dataUpdatedAt || undefined} /></>}
        actions={<MerchantButton disabled={inventoryQuery.isFetching} onClick={() => void inventoryQuery.refetch()} type="button" variant="outline"><RefreshCw aria-hidden="true" className={inventoryQuery.isFetching ? 'animate-spin' : undefined} />{inventoryQuery.isFetching ? 'Refreshing…' : 'Refresh'}</MerchantButton>}
      />
      <MerchantSection title="Stock list" description="Product, SKU, and current quantity breakdown for tracked inventory.">
        <div className="space-y-3">
          <MerchantFilterBar filters={[]} search={{ key: 'q', label: 'Search inventory', placeholder: 'Search by product, variant, or SKU' }} />
          {degradation.mode !== 'none' && hasInventoryPermission ? <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">Stock adjustments are unavailable until current inventory data is verified again.</p> : null}
          <MerchantInventoryListTable
            canAdjust={canAdjust}
            data={inventoryQuery.data}
            dataUpdatedAt={inventoryQuery.dataUpdatedAt}
            error={inventoryQuery.error}
            hasActiveFilters={Boolean(listState.search)}
            isError={inventoryQuery.isError}
            isPending={inventoryQuery.isPending}
            onAdjust={openAdjustment}
            onPaginationChange={updatePagination}
            onRetry={() => void inventoryQuery.refetch()}
            pageIndex={listState.pageIndex}
            pageSize={listState.pageSize}
          />
        </div>
      </MerchantSection>
      {selectedItem ? (
        <GovernanceActionDialog
          actionLabel="Adjust stock"
          confirmDisabled={!adjustmentValid}
          description="Record an explicit stock change. The quantity update and audit evidence are written together."
          isSubmitting={adjustmentMutation.isPending}
          layout="columns"
          onConfirm={confirmAdjustment}
          onOpenChange={closeAdjustment}
          open
          outcome={outcome}
          pendingLabel="Adjusting stock…"
          requiredPermission="act:inventory"
          scopeItems={[
            { label: 'Product', value: selectedItem.productName },
            { label: 'Variant', value: selectedItem.variantName },
            { label: 'SKU', value: selectedItem.sku, mono: true },
            { label: 'Current available', value: selectedItem.quantities.available.toLocaleString() },
          ]}
          title="Adjust inventory"
        >
          <div className="grid gap-3">
            <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="inventory-adjustment-type">Adjustment</label><Select value={adjustmentType} onValueChange={(value) => setAdjustmentType(value as 'increase' | 'decrease')}><SelectTrigger className="min-h-11 w-full sm:min-h-7" id="inventory-adjustment-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="increase">Increase stock</SelectItem><SelectItem value="decrease">Decrease stock</SelectItem></SelectContent></Select></div>
            <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="inventory-adjustment-quantity">Quantity</label><Input className="h-11 sm:h-7" id="inventory-adjustment-quantity" inputMode="numeric" min="1" onChange={(event) => setQuantityInput(event.target.value)} placeholder="Quantity" type="number" value={quantityInput} /><FieldDescription>Enter a whole quantity greater than zero.</FieldDescription></div>
            <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="inventory-reason-code">Reason code</label><Select value={reasonCode} onValueChange={(value) => setReasonCode(value as ReasonCode)}><SelectTrigger className="min-h-11 w-full sm:min-h-7" id="inventory-reason-code"><SelectValue /></SelectTrigger><SelectContent>{reasonCodes.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
            <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="inventory-adjustment-reason">Reason</label><Textarea id="inventory-adjustment-reason" onChange={(event) => setReasonInput(event.target.value)} placeholder="Explain why this stock change is needed" rows={3} value={reasonInput} /><FieldDescription>Required. This reason is stored with the stock movement.</FieldDescription></div>
            <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="inventory-adjustment-notes">Notes</label><Input className="h-11 sm:h-7" id="inventory-adjustment-notes" onChange={(event) => setNotesInput(event.target.value)} placeholder="Optional operational note" value={notesInput} /></div>
          </div>
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
