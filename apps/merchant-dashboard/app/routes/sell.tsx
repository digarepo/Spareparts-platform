/**
 * Defines the merchant in-store sales workspace.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/sell` — the dedicated mobile-first
 *   walk-in sales workflow.
 * - **Authority:** stock effects use the governed physical-sale mutation
 *   with caller-stable operation identity only; this screen never invents
 *   quantities, prices or accounting behavior.
 * - **Invariants:** one submission has one stock effect; uncertain outcomes
 *   say so honestly and retry under the same operation identity; the
 *   workspace itself never executes anything on entry.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { ChevronLeft, Loader2, Search } from 'lucide-react';

import { ContextActionBar } from '@spareparts/ui/components/ui/context-action-bar';

import {
  useMerchantInventoryListQuery,
  useMerchantSellCatalogQuery,
  type MerchantInventoryItem,
} from '../lib/inventory';
import { useMerchantPhysicalSaleMutation } from '../lib/inventory/physical-inventory';
import { usePersistentOperationId } from '../lib/inventory/operation-identity';
import {
  physicalSaleFailure,
  physicalSaleSuccessOutcome,
} from '../components/inventory/physical-inventory-workflows';
import { MerchantMobileFooter } from '../components/layout/mobile-shell-footer';
import { MobileNotificationBell } from '../components/layout/mobile-notification-bell';
import { MobilePagination } from '../components/lists/mobile-pagination';
import { formatResultRange, usePagedResultsFocus } from '../lib/pagination/paged-results';
import type { GovernanceActionOutcome } from '../components/governance/governance-action-dialog';

type Step = 'select' | 'quantity' | 'review' | 'done';

function units(value: number): string {
  return value.toLocaleString();
}

/**
 * Renders the guided in-store sale workflow.
 *
 * @returns The step-driven sales workspace.
 */
export default function SellWorkspaceRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const preselectVariant = searchParams.get('variant');
  const [step, setStep] = useState<Step>('select');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MerchantInventoryItem | null>(null);
  const [quantityInput, setQuantityInput] = useState('1');
  const [referenceInput, setReferenceInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [preselectMiss, setPreselectMiss] = useState(false);

  // Server-side search with debounce: a term only present on the final
  // catalog page must still be found from the first input, which client-side
  // filtering of a bounded page could never guarantee.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [listPage, setListPage] = useState(0);
  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedSearch(search);
      setListPage(0);
    }, 300);
    return () => clearTimeout(handle);
  }, [search]);

  const listQuery = useMerchantSellCatalogQuery(debouncedSearch, listPage);
  const { containerProps: pagedResultsProps } = usePagedResultsFocus(listPage);
  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data]);
  const sellTotal = listQuery.data?.pagination.total;
  const sellTotalPages = listQuery.data?.pagination.totalPages;
  const saleMutation = useMerchantPhysicalSaleMutation();
  const { clearOperationId, operationId, startNewOperationId } = usePersistentOperationId(
    'sale',
    selected?.catalogVariantId ?? 'unselected',
  );

  // Inventory entry points deep-link here with the exact variant. The lookup
  // is a dedicated server query rather than a scan of whichever catalog pages
  // happen to be loaded, so deep links resolve at any pagination depth.
  const preselectQuery = useMerchantInventoryListQuery(
    { catalogVariantId: preselectVariant ?? '', sellableOnly: true },
    { enabled: Boolean(preselectVariant) },
  );
  const preselectApplied = useRef(false);
  useEffect(() => {
    if (!preselectVariant || preselectApplied.current) return;
    const rows = preselectQuery.data?.items;
    if (!rows) return;
    preselectApplied.current = true;
    const match = rows.find(
      (item) =>
        item.catalogVariantId === preselectVariant && item.status.isActive && item.status.isSellable,
    );
    if (match) {
      setSelected(match);
      setStep('quantity');
    } else {
      setPreselectMiss(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('variant');
    setSearchParams(next, { replace: true });
  }, [preselectVariant, preselectQuery.data, searchParams, setSearchParams]);

  const quantity = Number(quantityInput);
  const quantityValid =
    /^\d{1,7}$/.test(quantityInput) && Number.isSafeInteger(quantity) && quantity > 0;
  const [quantityTouched, setQuantityTouched] = useState(false);
  const exceedsAvailable = selected !== null && quantityValid && quantity > selected.quantities.available;

  const resetForNextSale = () => {
    setSelected(null);
    setQuantityInput('1');
    setQuantityTouched(false);
    setReferenceInput('');
    setSearch('');
    setOutcome(null);
    setPreselectMiss(false);
    preselectApplied.current = false;
    startNewOperationId();
    setStep('select');
  };

  const commitSale = () => {
    if (!selected || !quantityValid) return;
    setOutcome(null);
    saleMutation.mutate(
      {
        catalogVariantId: selected.catalogVariantId,
        operationId,
        quantity,
        channel: 'walk_in',
        reference: referenceInput,
      },
      {
        onSuccess: (result) => {
          clearOperationId();
          setOutcome(physicalSaleSuccessOutcome(result));
          setStep('done');
        },
        onError: (error) => {
          setOutcome(physicalSaleFailure(error));
          setStep('review');
        },
      },
    );
  };

  const showQuantityError = !quantityValid && (quantityInput !== '' || quantityTouched);
  const effectLine = selected
    ? quantityValid
      ? exceedsAvailable
        ? `Only ${units(selected.quantities.available)} available. Reduce the quantity.`
        : `${units(selected.quantities.available - quantity)} available after sale.`
      : showQuantityError
        ? 'Enter a whole number greater than zero.'
        : ''
    : '';
  const effectIsError = exceedsAvailable || showQuantityError;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col px-4 py-4">
      {step === 'select' ? (
        <>
          {/* The browsing step composes notification access into its heading
              row; the focused quantity and review steps deliberately omit it. */}
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-xl font-semibold tracking-tight">Record sale</h1>
            <MobileNotificationBell />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose the product the customer is buying.
          </p>
          {preselectMiss ? (
            <p className="mt-3 rounded-lg border border-warning-border bg-card px-3 py-2 text-xs text-muted-foreground" role="status">
              The product you came from is not sellable right now. Choose another product or
              check its stock first.
            </p>
          ) : null}
          <label htmlFor="sell-search" className="sr-only">
            Find a product
          </label>
          <div className="relative mt-4">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              id="sell-search"
              inputMode="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Product name or SKU"
              autoComplete="off"
              className="min-h-12 w-full rounded-xl border border-input bg-card pl-9 pr-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div
            {...pagedResultsProps}
            className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card outline-none"
          >
            {listQuery.isPending ? (
              <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin" /> Loading stock…
              </p>
            ) : null}
            {listQuery.isError && items.length === 0 ? (
              <div className="px-4 py-6" role="alert">
                <p className="text-sm font-medium">Stock could not be loaded</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Check your connection and try again. Nothing was recorded.
                </p>
                <button
                  type="button"
                  onClick={() => void listQuery.refetch()}
                  className="mt-3 min-h-11 rounded-lg border border-border px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  Try again
                </button>
              </div>
            ) : null}
            {items.map((item) => {
              const outOfStock = item.quantities.available <= 0;
              return (
                <button
                  key={item.inventoryId}
                  type="button"
                  disabled={outOfStock}
                  aria-label={
                    outOfStock
                      ? `${item.productName} ${item.variantName}, out of stock. Receive stock before selling.`
                      : undefined
                  }
                  onClick={() => {
                    setSelected(item);
                    setStep('quantity');
                  }}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-accent active:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block break-words text-sm font-medium">
                      {item.productName}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {item.variantName} · {item.sku}
                    </span>
                    {outOfStock ? (
                      <span className="mt-0.5 block text-xs font-medium text-warning-foreground">
                        Out of stock. Receive stock to sell.
                      </span>
                    ) : null}
                  </span>
                  <span className="flex-none text-right">
                    <span className="block text-base font-semibold tabular-nums">
                      {units(item.quantities.available)}
                    </span>
                    <span className="block text-xs text-muted-foreground">available</span>
                  </span>
                </button>
              );
            })}
            {!listQuery.isPending && items.length === 0 && !listQuery.isError ? (
              <p className="px-4 py-6 text-sm text-muted-foreground" role="status">
                {search.trim()
                  ? 'No products match. Check the name or SKU.'
                  : 'No sellable stock yet. Add products and stock first.'}
              </p>
            ) : null}
          </div>
          {items.length > 0 ? (
            <div className="mt-3 pb-2">
              {sellTotal !== undefined ? (
                <p className="text-center text-xs text-muted-foreground" role="status">
                  {`Showing ${formatResultRange(
                    items.length > 0 ? listPage * 20 + 1 : 0,
                    listPage * 20 + items.length,
                    sellTotal,
                  )}`}
                </p>
              ) : null}
              {sellTotalPages !== undefined && sellTotalPages > 1 ? (
                <MobilePagination
                  label="Sellable product pages"
                  pageIndex={listPage}
                  totalPages={sellTotalPages}
                  range={
                    sellTotal !== undefined
                      ? formatResultRange(
                          items.length > 0 ? listPage * 20 + 1 : 0,
                          listPage * 20 + items.length,
                          sellTotal,
                        )
                      : undefined
                  }
                  onPageChange={setListPage}
                />
              ) : null}
              {listQuery.isError && items.length > 0 ? (
                <div className="mt-2 rounded-xl border border-border bg-card px-4 py-3" role="alert">
                  <p className="text-xs text-muted-foreground">
                    This page could not be refreshed. What you see is still accurate.
                  </p>
                  <button
                    type="button"
                    onClick={() => void listQuery.refetch()}
                    className="mt-2 min-h-10 w-full rounded-lg border border-border text-xs font-semibold outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    Try again
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {step === 'quantity' && selected ? (
        <>
          <button
            type="button"
            onClick={() => setStep('select')}
            className="-ml-2 mb-1 flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            Products
          </button>
          <h1 className="text-xl font-semibold tracking-tight">Record sale</h1>
          <div className="mt-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">{selected.productName}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {selected.variantName} · {selected.sku}
            </p>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">On hand</dt>
                <dd className="font-medium tabular-nums">{units(selected.quantities.onHand)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Available to sell</dt>
                <dd className="font-medium tabular-nums">
                  {units(selected.quantities.available)}
                </dd>
              </div>
            </dl>
          </div>
          <label htmlFor="sell-quantity" className="mt-5 block text-sm font-semibold">
            Quantity
          </label>
          <input
            id="sell-quantity"
            inputMode="numeric"
            value={quantityInput}
            onChange={(event) => {
              setQuantityInput(event.target.value);
              setOutcome(null);
            }}
            onBlur={() => setQuantityTouched(true)}
            autoComplete="off"
            autoFocus
            className="mt-1.5 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-lg outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <p className="sr-only" aria-live="polite">
            {effectLine}
          </p>
          <MerchantMobileFooter>
            <ContextActionBar
              action={
                <button
                  type="button"
                  disabled={!quantityValid || exceedsAvailable}
                  onClick={() => setStep('review')}
                  className="min-h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-50"
                >
                  Review
                </button>
              }
              hint={
                // The projected impact rides inside the keyboard-aware bar so
                // quantity, projection and Review stay visible together while
                // the numeric keypad is open.
                <span className={effectIsError ? 'font-medium text-destructive' : undefined}>
                  {effectLine}
                </span>
              }
            />
          </MerchantMobileFooter>
        </>
      ) : null}

      {step === 'review' && selected ? (
        <>
          <button
            type="button"
            onClick={() => setStep('quantity')}
            className="-ml-2 mb-1 flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            Quantity
          </button>
          <h1 className="text-xl font-semibold tracking-tight">Check before recording</h1>
          <div className="mt-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">{selected.productName}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {selected.variantName} · {selected.sku}
            </p>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Quantity sold</dt>
                <dd className="font-semibold tabular-nums">{units(quantity)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">On hand after</dt>
                <dd className="font-medium tabular-nums">
                  {units(selected.quantities.onHand - quantity)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Available after</dt>
                <dd className="font-medium tabular-nums">
                  {units(selected.quantities.available - quantity)}
                </dd>
              </div>
            </dl>
          </div>
          <label htmlFor="sell-reference" className="mt-4 block text-sm font-semibold">
            Counter reference <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <input
            id="sell-reference"
            value={referenceInput}
            onChange={(event) => setReferenceInput(event.target.value)}
            placeholder="Receipt or counter reference"
            autoComplete="off"
            maxLength={120}
            className="mt-1.5 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          {outcome && outcome.status !== 'success' ? (
            <div
              className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4"
              role="alert"
            >
              <p className="text-sm font-semibold">{outcome.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{outcome.description}</p>
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">
            Stock is reduced once when you confirm. If the connection fails, retry from this screen.
            The same sale can never be recorded twice.
          </p>
          <MerchantMobileFooter>
            <ContextActionBar
              action={
                <button
                  type="button"
                  disabled={saleMutation.isPending}
                  onClick={commitSale}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-60"
                >
                  {saleMutation.isPending ? (
                    <>
                      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                      Recording…
                    </>
                  ) : outcome && outcome.status !== 'success' ? (
                    'Try again'
                  ) : (
                    'Record sale'
                  )}
                </button>
              }
              hint={`Selling ${units(quantity)} × ${selected.productName}`}
            />
          </MerchantMobileFooter>
        </>
      ) : null}

      {step === 'done' && outcome?.status === 'success' ? (
        <>
          <div className="mt-8 text-center">
            <p className="text-lg font-semibold">{outcome.title}</p>
            <p className="mt-2 text-sm text-muted-foreground">{outcome.description}</p>
          </div>
          <div className="mt-8 space-y-3">
            <button
              type="button"
              onClick={resetForNextSale}
              className="min-h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
            >
              Record another sale
            </button>
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="min-h-12 w-full rounded-xl border border-border bg-card text-base font-semibold outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
            >
              Back to inventory
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
