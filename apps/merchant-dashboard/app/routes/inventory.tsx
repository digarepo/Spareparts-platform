/** Tenant inventory list and governed stock adjustment route. */

import { useEffect, useState } from 'react';
import type { PaginationState } from '@tanstack/react-table';
import { RefreshCw } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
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
import type { Route } from './+types/inventory';
import type {
  InventoryStockCountRecord,
  InventoryUntrackedVariant,
  PhysicalInventorySaleRecord,
} from '@spareparts/contracts/inventory';
import { MerchantFilterBar } from '../components/filter-bar';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import { MerchantInventoryListTable, UntrackedInventoryList } from '../components/inventory';
import { InventoryMobileCardList } from '../components/inventory/inventory-mobile-card-list';
import {
  InventoryStockCountDialog,
  parseWholeQuantityInput,
  PhysicalSaleHistoryDialog,
  PhysicalSaleReversalDialog,
} from '../components/inventory/physical-inventory-workflows';
import {
  MerchantButton,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import {
  defaultMerchantInventoryPageSize,
  useMerchantInventoryInitializationMutation,
  useMerchantInventorySellabilityMutation,
  flattenUntrackedPages,
  useMerchantUntrackedVariantsQuery,
  createMerchantStockCountAdjustmentPrefill,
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

const initializationReasonCodes = [['opening', 'Opening stock'], ...reasonCodes] as const;
type InitializationReasonCode = (typeof initializationReasonCodes)[number][0];

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('inventory');
}

export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantInventoryListSearchParams(searchParams);
  return {
    warmup: [
      merchantInventoryListQueryOptions({
        page: state.pageIndex + 1,
        pageSize: state.pageSize,
        search: state.search,
      }),
    ],
  };
});

function adjustmentFailure(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    return {
      status: 'error',
      title: 'Adjustment failed',
      description:
        error.status === 403
          ? 'Your account does not have the required inventory action permission.'
          : error.status === 409
            ? `${error.message} No stock was changed.`
            : 'The inventory adjustment could not be completed. No stock change should be assumed.',
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Adjustment failed',
    description: 'The request could not be completed. No stock change should be assumed.',
  };
}

export default function InventoryRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseMerchantInventoryListSearchParams(searchParams);
  const inventoryQuery = useMerchantInventoryListQuery({
    page: listState.pageIndex + 1,
    pageSize: listState.pageSize,
    search: listState.search,
  });
  // The untracked list owns its search term, pagination and count entirely;
  // the tracked list page or search never governs it.
  const [untrackedSearchInput, setUntrackedSearchInput] = useState('');
  const [untrackedSearch, setUntrackedSearch] = useState('');
  useEffect(() => {
    const handle = setTimeout(() => setUntrackedSearch(untrackedSearchInput), 300);
    return () => clearTimeout(handle);
  }, [untrackedSearchInput]);
  const untrackedQuery = useMerchantUntrackedVariantsQuery(untrackedSearch);
  const untrackedItems = flattenUntrackedPages(untrackedQuery.data?.pages);
  const untrackedTotal = untrackedQuery.data?.pages[0]?.pagination.total;
  const adjustmentMutation = useMerchantInventoryAdjustmentMutation();
  const initializationMutation = useMerchantInventoryInitializationMutation();
  const sellabilityMutation = useMerchantInventorySellabilityMutation();
  const { state: authState } = useMerchantAuth();
  const [selectedItem, setSelectedItem] = useState<MerchantInventoryItem | null>(null);
  const [selectedUntrackedItem, setSelectedUntrackedItem] =
    useState<InventoryUntrackedVariant | null>(null);
  const [selectedSellabilityItem, setSelectedSellabilityItem] =
    useState<MerchantInventoryItem | null>(null);
  const [selectedSaleItem, setSelectedSaleItem] = useState<MerchantInventoryItem | null>(null);
  const [selectedCountItem, setSelectedCountItem] = useState<MerchantInventoryItem | null>(null);
  const [selectedSaleReversal, setSelectedSaleReversal] =
    useState<PhysicalInventorySaleRecord | null>(null);
  const [sellabilityTarget, setSellabilityTarget] = useState(false);
  const [adjustmentType, setAdjustmentType] = useState<'increase' | 'decrease'>('increase');
  const [quantityInput, setQuantityInput] = useState('');
  const [reasonCode, setReasonCode] = useState<ReasonCode>('restock');
  const [reasonInput, setReasonInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [openingQuantityInput, setOpeningQuantityInput] = useState('0');
  const [initialSellable, setInitialSellable] = useState<'yes' | 'no'>('no');
  const [lowStockThresholdInput, setLowStockThresholdInput] = useState('');
  const [initializationReasonCode, setInitializationReasonCode] =
    useState<InitializationReasonCode>('opening');
  const [initializationReasonInput, setInitializationReasonInput] = useState('');
  const [initializationNotesInput, setInitializationNotesInput] = useState('');
  const [sellabilityReasonInput, setSellabilityReasonInput] = useState('');
  const [sellabilityNotesInput, setSellabilityNotesInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [initializationOutcome, setInitializationOutcome] =
    useState<GovernanceActionOutcome | null>(null);
  const [sellabilityOutcome, setSellabilityOutcome] = useState<GovernanceActionOutcome | null>(
    null,
  );

  const degradation = evaluateAdminDataDegradation(
    inventoryQuery.isError ? inventoryQuery.error : undefined,
    Boolean(inventoryQuery.data),
  );
  const hasInventoryPermission =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'inventory');
  const canMutateInventory = hasInventoryPermission && degradation.mode === 'none';
  const quantity = parseWholeQuantityInput(quantityInput);
  const adjustmentValid =
    Boolean(selectedItem) &&
    Number.isInteger(quantity) &&
    quantity > 0 &&
    reasonInput.trim().length >= 3;
  const openingQuantity = parseWholeQuantityInput(openingQuantityInput);
  const lowStockThreshold = lowStockThresholdInput.trim()
    ? parseWholeQuantityInput(lowStockThresholdInput)
    : undefined;
  const initializationValid =
    Boolean(selectedUntrackedItem) &&
    Number.isInteger(openingQuantity) &&
    openingQuantity >= 0 &&
    initializationReasonInput.trim().length >= 10 &&
    (lowStockThreshold === undefined ||
      (Number.isInteger(lowStockThreshold) && lowStockThreshold >= 0));
  const sellabilityValid =
    Boolean(selectedSellabilityItem) && sellabilityReasonInput.trim().length >= 10;

  function updatePagination(pagination: PaginationState) {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== defaultMerchantInventoryPageSize)
      next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  }

  function openAdjustment(
    item: MerchantInventoryItem,
    prefill?: {
      adjustmentType: 'increase' | 'decrease';
      quantity: number;
      reason: string;
      notes?: string;
    },
  ) {
    setSelectedItem(item);
    setAdjustmentType(prefill?.adjustmentType ?? 'increase');
    setQuantityInput(prefill ? String(prefill.quantity) : '');
    setReasonCode(prefill ? 'correction' : 'restock');
    setReasonInput(prefill?.reason ?? '');
    setNotesInput(prefill?.notes ?? '');
    setOutcome(null);
    adjustmentMutation.reset();
  }

  function closeAdjustment(open: boolean) {
    if (open) return;
    setSelectedItem(null);
    setOutcome(null);
    adjustmentMutation.reset();
  }

  function openInitialization(item: InventoryUntrackedVariant) {
    setSelectedUntrackedItem(item);
    setOpeningQuantityInput('0');
    setInitialSellable('no');
    setLowStockThresholdInput('');
    setInitializationReasonCode('opening');
    setInitializationReasonInput('');
    setInitializationNotesInput('');
    setInitializationOutcome(null);
    initializationMutation.reset();
  }

  function closeInitialization(open: boolean) {
    if (open) return;
    setSelectedUntrackedItem(null);
    setInitializationOutcome(null);
    initializationMutation.reset();
  }

  function initializationFailure(error: unknown): GovernanceActionOutcome {
    if (error instanceof ApiError) {
      return {
        status: 'error',
        title: 'Inventory initialization failed',
        description:
          error.status === 403
            ? 'Your account does not have the required inventory action permission.'
            : error.status === 409
              ? `${error.message} No inventory record was created.`
              : 'Inventory initialization could not be completed. No inventory record should be assumed.',
        correlationId: error.correlationId,
      };
    }
    return {
      status: 'error',
      title: 'Inventory initialization failed',
      description: 'The request could not be completed. No inventory record should be assumed.',
    };
  }

  function confirmInitialization() {
    if (!selectedUntrackedItem || !initializationValid) return;
    initializationMutation.mutate(
      {
        catalogVariantId: selectedUntrackedItem.catalogVariantId,
        openingQuantity,
        isSellable: initialSellable === 'yes',
        lowStockThreshold,
        reason: initializationReasonInput.trim(),
        reasonCode: initializationReasonCode,
        notes: initializationNotesInput.trim() || undefined,
      },
      {
        onSuccess: (result) =>
          setInitializationOutcome({
            status: 'success',
            title: 'Inventory tracking started',
            description: `${selectedUntrackedItem.sku} is now tracked with ${result.quantities.onHand.toLocaleString()} on hand.`,
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) => setInitializationOutcome(initializationFailure(error)),
      },
    );
  }

  // Every sale entry point converges on the guided sell workspace with the
  // exact variant preselected; there is no duplicate recording dialog.
  function openPhysicalSale(item: MerchantInventoryItem) {
    void navigate(`/sell?variant=${item.catalogVariantId}`);
  }

  // Mobile receive and count entries converge on the guided task workspaces;
  // desktop keeps its dense dialogs through the separate table wiring.
  function openReceiveWorkspace(item: MerchantInventoryItem) {
    void navigate(`/inventory/receive?variant=${item.catalogVariantId}`);
  }

  function openCountWorkspace(item: MerchantInventoryItem) {
    void navigate(`/inventory/count?variant=${item.catalogVariantId}`);
  }

  function openSaleHistory(item: MerchantInventoryItem) {
    setSelectedSaleItem(item);
  }

  function closeSaleHistory(open: boolean) {
    if (open) return;
    setSelectedSaleItem(null);
  }

  function openStockCount(item: MerchantInventoryItem) {
    setSelectedCountItem(item);
  }

  function closeStockCount(open: boolean) {
    if (open) return;
    setSelectedCountItem(null);
  }

  function openSaleReversal(sale: PhysicalInventorySaleRecord) {
    setSelectedSaleItem(null);
    setSelectedSaleReversal(sale);
  }

  function closeSaleReversal(open: boolean) {
    if (open) return;
    setSelectedSaleReversal(null);
  }

  function openSellability(item: MerchantInventoryItem, prefilledReason?: string) {
    setSelectedSellabilityItem(item);
    setSellabilityTarget(!item.status.isSellable);
    setSellabilityReasonInput(prefilledReason ?? '');
    setSellabilityNotesInput('');
    setSellabilityOutcome(null);
    sellabilityMutation.reset();
  }

  function openCountCorrectionAdjustment(
    item: MerchantInventoryItem,
    count: InventoryStockCountRecord,
  ) {
    setSelectedCountItem(null);
    openAdjustment(item, createMerchantStockCountAdjustmentPrefill(count));
  }

  function markUncertainCountNotSellable(
    item: MerchantInventoryItem,
    count: InventoryStockCountRecord,
  ) {
    setSelectedCountItem(null);
    openSellability(
      item,
      `Physical count uncertainty requires investigation. Counted ${count.countedQuantity.toLocaleString()} while the system showed ${count.systemOnHandQuantity.toLocaleString()} on hand.`,
    );
  }

  function closeSellability(open: boolean) {
    if (open) return;
    setSelectedSellabilityItem(null);
    setSellabilityOutcome(null);
    sellabilityMutation.reset();
  }

  function sellabilityFailure(error: unknown): GovernanceActionOutcome {
    if (error instanceof ApiError) {
      return {
        status: 'error',
        title: 'Sellability update failed',
        description:
          error.status === 403
            ? 'Your account does not have the required inventory action permission.'
            : error.status === 409
              ? `${error.message} Sellability was not changed.`
              : 'The sellability update could not be completed. No sellability change should be assumed.',
        correlationId: error.correlationId,
      };
    }
    return {
      status: 'error',
      title: 'Sellability update failed',
      description: 'The request could not be completed. No sellability change should be assumed.',
    };
  }

  function confirmSellability() {
    if (!selectedSellabilityItem || !sellabilityValid) return;
    sellabilityMutation.mutate(
      {
        catalogVariantId: selectedSellabilityItem.catalogVariantId,
        isSellable: sellabilityTarget,
        reason: sellabilityReasonInput.trim(),
        notes: sellabilityNotesInput.trim() || undefined,
      },
      {
        onSuccess: (result) =>
          setSellabilityOutcome({
            status: 'success',
            title: 'Sellability updated',
            description: `${selectedSellabilityItem.sku} is now ${result.isSellable ? 'sellable' : 'not sellable'}.`,
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) => setSellabilityOutcome(sellabilityFailure(error)),
      },
    );
  }

  function confirmAdjustment() {
    if (!selectedItem || !adjustmentValid) return;
    adjustmentMutation.mutate(
      {
        catalogVariantId: selectedItem.catalogVariantId,
        adjustmentType,
        quantity,
        reason: reasonInput.trim(),
        reasonCode,
        notes: notesInput.trim() || undefined,
      },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: 'Inventory adjusted',
            description: `Available stock is now ${result.quantities.available.toLocaleString()} for ${selectedItem.sku}.`,
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) => setOutcome(adjustmentFailure(error)),
      },
    );
  }

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Inventory"
        description="Stock controlled by your store."
        metadata={
          <MerchantLastRefreshed refreshedAt={inventoryQuery.dataUpdatedAt || undefined} />
        }
        actions={
          <div className="hidden sm:block">
            <MerchantButton
              disabled={inventoryQuery.isFetching}
              onClick={() => void inventoryQuery.refetch()}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={inventoryQuery.isFetching ? 'animate-spin' : undefined}
              />
              {inventoryQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </MerchantButton>
          </div>
        }
      />
      <MerchantSection title="Stock list">
        <div className="space-y-3">
          <MerchantFilterBar
            filters={[]}
            search={{
              key: 'q',
              label: 'Search inventory',
              placeholder: 'Search by product, variant, or SKU',
            }}
          />
          {degradation.mode !== 'none' && hasInventoryPermission ? (
            <p className="rounded-lg border px-3 py-2 text-xs text-muted-foreground">
              Physical sales, stock counts, and stock adjustments are unavailable until current
              inventory data is verified again.
            </p>
          ) : null}
          <div className="sm:hidden">
            <InventoryMobileCardList
              canMutateInventory={canMutateInventory}
              data={inventoryQuery.data}
              hasActiveFilters={Boolean(listState.search)}
              isError={inventoryQuery.isError}
              isPending={inventoryQuery.isPending}
              onReceiveStock={openReceiveWorkspace}
              onRecordCount={openCountWorkspace}
              onRecordSale={openPhysicalSale}
              onReverseSale={openSaleReversal}
              onRetry={() => void inventoryQuery.refetch()}
            />
            {inventoryQuery.data && inventoryQuery.data.pagination.totalPages > 1 ? (
              <nav
                aria-label="Inventory pages"
                className="mt-3 flex items-center justify-between"
              >
                <button
                  type="button"
                  disabled={listState.pageIndex === 0}
                  onClick={() =>
                    updatePagination({
                      pageIndex: listState.pageIndex - 1,
                      pageSize: listState.pageSize,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="text-sm text-muted-foreground">
                  {`Page ${listState.pageIndex + 1} of ${inventoryQuery.data.pagination.totalPages}`}
                </span>
                <button
                  type="button"
                  disabled={
                    listState.pageIndex + 1 >= inventoryQuery.data.pagination.totalPages
                  }
                  onClick={() =>
                    updatePagination({
                      pageIndex: listState.pageIndex + 1,
                      pageSize: listState.pageSize,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
                >
                  Next
                </button>
              </nav>
            ) : null}
          </div>
          <div className="hidden sm:block">
            <MerchantInventoryListTable
              canMutateInventory={canMutateInventory}
              data={inventoryQuery.data}
              dataUpdatedAt={inventoryQuery.dataUpdatedAt}
              error={inventoryQuery.error}
              hasActiveFilters={Boolean(listState.search)}
              isError={inventoryQuery.isError}
              isPending={inventoryQuery.isPending}
              onAdjust={openAdjustment}
              onOpenSaleHistory={openSaleHistory}
              onRecordCount={openStockCount}
              onRecordSale={openPhysicalSale}
              onSetSellability={openSellability}
              onPaginationChange={updatePagination}
              onRetry={() => void inventoryQuery.refetch()}
              pageIndex={listState.pageIndex}
              pageSize={listState.pageSize}
            />
          </div>
        </div>
      </MerchantSection>
      <div className="sm:hidden">
        <details className="rounded-xl border border-border bg-card">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
            Untracked variants
            <span className="text-xs font-normal text-muted-foreground">
              {untrackedTotal !== undefined
                ? `${untrackedTotal.toLocaleString()} not yet tracked`
                : '…'}
            </span>
          </summary>
          <div className="border-t border-border px-2 py-2">
            <label htmlFor="untracked-search-mobile" className="sr-only">
              Search untracked variants
            </label>
            <input
              id="untracked-search-mobile"
              inputMode="search"
              value={untrackedSearchInput}
              onChange={(event) => setUntrackedSearchInput(event.target.value)}
              placeholder="Search untracked variants"
              autoComplete="off"
              className="mb-2 min-h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            <UntrackedInventoryList
              canInitialize={hasInventoryPermission}
              continuationFailed={untrackedQuery.isError && untrackedItems.length > 0}
              error={untrackedQuery.error}
              hasNextPage={untrackedQuery.hasNextPage}
              isFetchingNextPage={untrackedQuery.isFetchingNextPage}
              isPending={untrackedQuery.isPending}
              items={untrackedItems}
              onInitialize={openInitialization}
              onLoadMore={() => void untrackedQuery.fetchNextPage()}
              onRetry={() => void untrackedQuery.refetch()}
              total={untrackedTotal}
            />
          </div>
        </details>
      </div>
      <div className="hidden sm:block">
        <MerchantSection
          title="Untracked variants"
          description="Catalog variants that do not yet have operational inventory records. Starting tracking is an explicit governed action."
        >
          <div className="mb-3 max-w-sm">
            <label htmlFor="untracked-search-desktop" className="sr-only">
              Search untracked variants
            </label>
            <Input
              id="untracked-search-desktop"
              inputMode="search"
              value={untrackedSearchInput}
              onChange={(event) => setUntrackedSearchInput(event.target.value)}
              placeholder="Search untracked variants"
              autoComplete="off"
            />
          </div>
          <UntrackedInventoryList
            canInitialize={hasInventoryPermission}
            continuationFailed={untrackedQuery.isError && untrackedItems.length > 0}
            error={untrackedQuery.error}
            hasNextPage={untrackedQuery.hasNextPage}
            isFetchingNextPage={untrackedQuery.isFetchingNextPage}
            isPending={untrackedQuery.isPending}
            items={untrackedItems}
            onInitialize={openInitialization}
            onLoadMore={() => void untrackedQuery.fetchNextPage()}
            onRetry={() => void untrackedQuery.refetch()}
            total={untrackedTotal}
          />
        </MerchantSection>
      </div>
      {selectedSaleItem ? (
        <PhysicalSaleHistoryDialog
          item={selectedSaleItem}
          onOpenChange={closeSaleHistory}
          onReverseSale={openSaleReversal}
          open
        />
      ) : null}
      {selectedSaleReversal ? (
        <PhysicalSaleReversalDialog
          onOpenChange={closeSaleReversal}
          open
          sale={selectedSaleReversal}
        />
      ) : null}
      {selectedCountItem ? (
        <InventoryStockCountDialog
          item={selectedCountItem}
          onAdjustStock={openCountCorrectionAdjustment}
          onMarkNotSellable={markUncertainCountNotSellable}
          onOpenChange={closeStockCount}
          open
        />
      ) : null}
      {selectedItem ? (
        <GovernanceActionDialog
          actionLabel={adjustmentType === 'increase' ? 'Receive stock' : 'Reduce stock'}
          confirmDisabled={!adjustmentValid}
          description={
            adjustmentType === 'increase'
              ? 'Record stock arriving at your store. The quantity update and audit evidence are written together.'
              : 'Record stock leaving your store outside a sale. The quantity update and audit evidence are written together.'
          }
          isSubmitting={adjustmentMutation.isPending}
          layout="columns"
          onConfirm={confirmAdjustment}
          onOpenChange={closeAdjustment}
          open
          outcome={outcome}
          pendingLabel={adjustmentType === 'increase' ? 'Receiving stock…' : 'Reducing stock…'}
          requiredPermission="act:inventory"
          scopeItems={[
            { label: 'Product', value: selectedItem.productName },
            { label: 'Variant', value: selectedItem.variantName },
            { label: 'SKU', value: selectedItem.sku, mono: true },
            {
              label: 'Current available',
              value: selectedItem.quantities.available.toLocaleString(),
            },
          ]}
          title={adjustmentType === 'increase' ? 'Receive stock' : 'Reduce stock'}
        >
          <div className="grid gap-3">
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-adjustment-type">
                Adjustment
              </FieldLabel>
              <Select
                value={adjustmentType}
                onValueChange={(value) => setAdjustmentType(value as 'increase' | 'decrease')}
              >
                <SelectTrigger
                  className="min-h-11 w-full sm:min-h-7"
                  id="inventory-adjustment-type"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="increase">Increase stock</SelectItem>
                  <SelectItem value="decrease">Decrease stock</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-adjustment-quantity">
                Quantity
              </FieldLabel>
              <Input
                className="h-11 sm:h-7"
                id="inventory-adjustment-quantity"
                inputMode="numeric"
                min="1"
                onChange={(event) => setQuantityInput(event.target.value)}
                placeholder="Quantity"
                type="number"
                value={quantityInput}
              />
              <FieldDescription>Enter a whole quantity greater than zero.</FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-reason-code">
                Reason code
              </FieldLabel>
              <Select
                value={reasonCode}
                onValueChange={(value) => setReasonCode(value as ReasonCode)}
              >
                <SelectTrigger className="min-h-11 w-full sm:min-h-7" id="inventory-reason-code">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {reasonCodes.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-adjustment-reason">
                Reason
              </FieldLabel>
              <Textarea
                id="inventory-adjustment-reason"
                onChange={(event) => setReasonInput(event.target.value)}
                placeholder="Explain why this stock change is needed"
                rows={3}
                value={reasonInput}
              />
              <FieldDescription>
                Required. This reason is stored with the stock movement.
              </FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-adjustment-notes">
                Notes
              </FieldLabel>
              <Input
                className="h-11 sm:h-7"
                id="inventory-adjustment-notes"
                onChange={(event) => setNotesInput(event.target.value)}
                placeholder="Optional operational note"
                value={notesInput}
              />
            </Field>
          </div>
        </GovernanceActionDialog>
      ) : null}
      {selectedSellabilityItem ? (
        <GovernanceActionDialog
          actionLabel={sellabilityTarget ? 'Make sellable' : 'Make not sellable'}
          confirmDisabled={!sellabilityValid}
          description="Record an explicit sellability decision. Availability for purchase attempts changes only after the governed update succeeds."
          isSubmitting={sellabilityMutation.isPending}
          layout="columns"
          onConfirm={confirmSellability}
          onOpenChange={closeSellability}
          open
          outcome={sellabilityOutcome}
          pendingLabel="Updating sellability…"
          requiredPermission="act:inventory"
          scopeItems={[
            { label: 'Product', value: selectedSellabilityItem.productName },
            { label: 'Variant', value: selectedSellabilityItem.variantName },
            { label: 'SKU', value: selectedSellabilityItem.sku, mono: true },
            { label: 'New sellable state', value: sellabilityTarget ? 'Sellable' : 'Not sellable' },
          ]}
          title="Change sellability"
        >
          <div className="grid gap-3">
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-sellability-reason">
                Reason
              </FieldLabel>
              <Textarea
                id="inventory-sellability-reason"
                onChange={(event) => setSellabilityReasonInput(event.target.value)}
                placeholder="Explain this sellability decision"
                rows={3}
                value={sellabilityReasonInput}
              />
              <FieldDescription>
                Required. Use at least 10 characters. This reason is stored with the audit evidence.
              </FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-sellability-notes">
                Notes
              </FieldLabel>
              <Input
                className="h-11 sm:h-7"
                id="inventory-sellability-notes"
                onChange={(event) => setSellabilityNotesInput(event.target.value)}
                placeholder="Optional operational note"
                value={sellabilityNotesInput}
              />
            </Field>
          </div>
        </GovernanceActionDialog>
      ) : null}
      {selectedUntrackedItem ? (
        <GovernanceActionDialog
          actionLabel="Start tracking"
          confirmDisabled={!initializationValid}
          description="Create the initial inventory record for this variant. An opening quantity greater than zero also creates the opening stock movement."
          isSubmitting={initializationMutation.isPending}
          layout="columns"
          onConfirm={confirmInitialization}
          onOpenChange={closeInitialization}
          open
          outcome={initializationOutcome}
          pendingLabel="Starting tracking…"
          requiredPermission="act:inventory"
          scopeItems={[
            { label: 'Product', value: selectedUntrackedItem.productName },
            { label: 'Variant', value: selectedUntrackedItem.variantName },
            { label: 'SKU', value: selectedUntrackedItem.sku, mono: true },
            { label: 'Initial sellable', value: initialSellable === 'yes' ? 'Yes' : 'No' },
          ]}
          title="Start tracking inventory"
        >
          <div className="grid gap-3">
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-opening-quantity">
                Opening quantity
              </FieldLabel>
              <Input
                className="h-11 sm:h-7"
                id="inventory-opening-quantity"
                inputMode="numeric"
                min="0"
                onChange={(event) => setOpeningQuantityInput(event.target.value)}
                placeholder="0"
                type="number"
                value={openingQuantityInput}
              />
              <FieldDescription>
                Use zero when the variant is tracked before stock arrives.
              </FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-initial-sellable">
                Sellable when created
              </FieldLabel>
              <Select
                value={initialSellable}
                onValueChange={(value) => setInitialSellable(value as 'yes' | 'no')}
              >
                <SelectTrigger
                  className="min-h-11 w-full sm:min-h-7"
                  id="inventory-initial-sellable"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="no">No, keep unavailable for purchase</SelectItem>
                  <SelectItem value="yes">Yes, allow purchase attempts</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>
                This is an explicit availability decision and can be governed separately later.
              </FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-low-stock-threshold">
                Low stock threshold
              </FieldLabel>
              <Input
                className="h-11 sm:h-7"
                id="inventory-low-stock-threshold"
                inputMode="numeric"
                min="0"
                onChange={(event) => setLowStockThresholdInput(event.target.value)}
                placeholder="Optional"
                type="number"
                value={lowStockThresholdInput}
              />
            </Field>
            <Field className="grid gap-2">
              <FieldLabel
                className="text-xs font-medium"
                htmlFor="inventory-initialization-reason-code"
              >
                Reason code
              </FieldLabel>
              <Select
                value={initializationReasonCode}
                onValueChange={(value) =>
                  setInitializationReasonCode(value as InitializationReasonCode)
                }
              >
                <SelectTrigger
                  className="min-h-11 w-full sm:min-h-7"
                  id="inventory-initialization-reason-code"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {initializationReasonCodes.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-initialization-reason">
                Reason
              </FieldLabel>
              <Textarea
                id="inventory-initialization-reason"
                onChange={(event) => setInitializationReasonInput(event.target.value)}
                placeholder="Explain why inventory tracking is starting"
                rows={3}
                value={initializationReasonInput}
              />
              <FieldDescription>
                Required. Use at least 10 characters. This reason is stored with the audit evidence.
              </FieldDescription>
            </Field>
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="inventory-initialization-notes">
                Notes
              </FieldLabel>
              <Input
                className="h-11 sm:h-7"
                id="inventory-initialization-notes"
                onChange={(event) => setInitializationNotesInput(event.target.value)}
                placeholder="Optional operational note"
                value={initializationNotesInput}
              />
            </Field>
          </div>
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
