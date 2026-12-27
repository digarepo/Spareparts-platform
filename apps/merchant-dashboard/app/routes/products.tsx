/**
 * Defines the tenant products directory route.
 *
 * @remarks
 * - **Scope:** merchant-dashboard products list (TENANTUI11-050).
 * - **Authority:** shareable URL state, validated server-paginated queries.
 * - **Invariants:** permission-gated; cross-tenant data can never render.
 */

import { useState } from 'react';
import type { PaginationState } from '@tanstack/react-table';
import { Plus, RefreshCw } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';

import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import type { Route } from './+types/products';

import { MerchantFilterBar } from '../components/filter-bar';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { MerchantProductListTable } from '../components/catalog';
import { ProductMobileCardList } from '../components/catalog/product-mobile-card-list';
import { MobilePagination } from '../components/lists/mobile-pagination';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import {
  merchantProductListQueryOptions,
  parseMerchantProductListSearchParams,
  useMerchantProductCreateMutation,
  useMerchantProductListQuery,
  useMerchantPricingPolicyQuery,
} from '../lib/catalog';
import { VatPriceEntry } from '../components/catalog/vat-price-entry';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';

/**
 * Provides document metadata for the products route.
 */
export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('products');
}

/**
 * Prefetches the products-list query represented by the shareable URL.
 */
export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantProductListSearchParams(searchParams);
  return {
    warmup: [
      merchantProductListQueryOptions({
        page: state.pageIndex + 1,
        pageSize: state.pageSize,
        search: state.search,
        status: state.status,
      }),
    ],
  };
});

const productStatusLabels: Record<string, string> = {
  draft: 'Draft',
  published: 'Published',
  inactive: 'Inactive',
};

/**
 * Renders the permission-gated tenant products directory.
 */
export default function ProductsRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseMerchantProductListSearchParams(searchParams);
  const productsQuery = useMerchantProductListQuery({
    page: listState.pageIndex + 1,
    pageSize: listState.pageSize,
    search: listState.search,
    status: listState.status,
  });
  const hasActiveFilters = Boolean(listState.search || listState.status);
  const { state: authState } = useMerchantAuth();
  const createMutation = useMerchantProductCreateMutation();
  const pricingPolicyQuery = useMerchantPricingPolicyQuery();
  const [createOpen, setCreateOpen] = useState(false);
  const [createOutcome, setCreateOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [variantNameInput, setVariantNameInput] = useState('');
  const [skuInput, setSkuInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [priceResolution, setPriceResolution] = useState<{
    storedPrice: string | null;
    isValid: boolean;
  }>({ storedPrice: null, isValid: true });
  const [stockInput, setStockInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [createdProductId, setCreatedProductId] = useState<string | null>(null);

  const canCreate =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'catalog');
  const canInitializeInventory =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'inventory');
  const priceValue = priceResolution.storedPrice === null ? null : Number(priceResolution.storedPrice);
  const stockValue = stockInput.trim() === '' ? null : Number.parseInt(stockInput, 10);
  const priceValid =
    priceResolution.isValid && (priceValue === null || (Number.isFinite(priceValue) && priceValue >= 0));
  const stockValid = stockValue === null || (Number.isInteger(stockValue) && stockValue >= 0);
  const createValid =
    nameInput.trim().length > 0 &&
    variantNameInput.trim().length > 0 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(skuInput.trim()) &&
    priceValid &&
    stockValid &&
    reasonInput.trim().length >= 10;

  function openCreate() {
    setCreateOpen(true);
    setCreateOutcome(null);
    setCreatedProductId(null);
    setNameInput('');
    setDescriptionInput('');
    setVariantNameInput('');
    setSkuInput('');
    setPriceInput('');
    setPriceResolution({ storedPrice: null, isValid: true });
    setStockInput('');
    setReasonInput('');
    createMutation.reset();
  }

  function closeCreate(open: boolean) {
    if (open) return;
    setCreateOpen(false);
    setCreateOutcome(null);
    setCreatedProductId(null);
    createMutation.reset();
  }

  function confirmCreate() {
    if (!createValid) return;
    createMutation.mutate(
      {
        name: nameInput.trim(),
        description: descriptionInput.trim() ? descriptionInput.trim() : null,
        reason: reasonInput.trim(),
        initialVariant: {
          name: variantNameInput.trim(),
          sku: skuInput.trim(),
          price: priceValue,
          openingStock: canInitializeInventory ? stockValue : null,
        },
      },
      {
        onSuccess: (result) => {
          setCreatedProductId(result.product.id);
          const initialization = (
            result as { inventoryInitialization?: { initialized: boolean; message?: string } }
          ).inventoryInitialization;
          setCreateOutcome({
            status: 'success',
            title: 'Product created',
            description: initialization
              ? initialization.initialized
                ? 'The product was created as a draft and its opening stock initialized operational inventory. Publish it from the product detail page when it is ready for the storefront.'
                : `${initialization.message ?? 'Opening stock could not be initialized.'} The product draft was created and the variant is untracked.`
              : 'The product was created as a draft. Publish it from the product detail page when it is ready for the storefront.',
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          });
        },
        onError: (error) => {
          if (error instanceof ApiError) {
            setCreateOutcome({
              status: 'error',
              title: 'Creation failed',
              description:
                error.status === 403
                  ? error.message &&
                    error.message !== 'Forbidden' &&
                    !error.message.startsWith('The act:catalog')
                    ? error.message
                    : 'Your account does not have the required catalog action permission.'
                  : error.status === 422
                    ? `${error.message} No product was created.`
                    : 'The product could not be created. Nothing was saved.',
              correlationId: error.correlationId,
            });
          } else {
            setCreateOutcome({
              status: 'error',
              title: 'Creation failed',
              description: 'The request could not be completed. No product was created.',
            });
          }
        },
      },
    );
  }

  const updatePagination = (pagination: PaginationState) => {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== 20) next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  };

  return (
    <MerchantPage>
      <MerchantPageHeader
        eyebrow="Store catalog"
        title="Products"
        description="Your store catalog: products, pricing, and listing status."
        metadata={
          <>
            <MerchantLastRefreshed refreshedAt={productsQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <>
            {canCreate ? (
              <MerchantButton onClick={openCreate} type="button">
                <Plus aria-hidden="true" />
                Add product
              </MerchantButton>
            ) : null}
            <MerchantButton
              className="hidden sm:inline-flex"
              disabled={productsQuery.isFetching}
              onClick={() => void productsQuery.refetch()}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={productsQuery.isFetching ? 'animate-spin' : undefined}
              />
              {productsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </MerchantButton>
          </>
        }
      />

      <MerchantSection
        title="Products directory"
        description="Select a product to view details or edit pricing and status."
      >
        <div className="space-y-3">
          <MerchantFilterBar
            filters={[
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: Object.entries(productStatusLabels).map(([value, label]) => ({
                  value,
                  label,
                })),
              },
            ]}
            search={{
              key: 'q',
              label: 'Search products',
              placeholder: 'Search by name or SKU',
            }}
          />
          <div className="sm:hidden">
            <ProductMobileCardList
              data={productsQuery.data}
              hasActiveFilters={hasActiveFilters}
              isError={productsQuery.isError}
              isPending={productsQuery.isPending}
              onRetry={() => void productsQuery.refetch()}
            />
            {productsQuery.data ? (
              <MobilePagination
                label="Product pages"
                pageIndex={listState.pageIndex}
                totalPages={productsQuery.data.totalPages}
                onPageChange={(pageIndex) =>
                  updatePagination({ pageIndex, pageSize: listState.pageSize })
                }
              />
            ) : null}
          </div>
          <div className="hidden sm:block">
            <MerchantProductListTable
              data={productsQuery.data}
              dataUpdatedAt={productsQuery.dataUpdatedAt}
              error={productsQuery.error}
              hasActiveFilters={hasActiveFilters}
              isError={productsQuery.isError}
              isPending={productsQuery.isPending}
              onOpenProduct={(product) => navigate(`/products/${encodeURIComponent(product.id)}`)}
              onPaginationChange={updatePagination}
              onRetry={() => void productsQuery.refetch()}
              pageIndex={listState.pageIndex}
              pageSize={listState.pageSize}
            />
          </div>
        </div>
      </MerchantSection>

      {createOpen ? (
        <GovernanceActionDialog
          actionLabel="Create product"
          confirmDisabled={!createValid}
          description="Products start as drafts. Publish from the product detail page when ready."
          isSubmitting={createMutation.isPending}
          onConfirm={confirmCreate}
          onOpenChange={closeCreate}
          open
          outcome={createOutcome}
          pendingLabel="Creating product…"
          layout="columns"
          requiredPermission="act:catalog"
          scopeItems={[
            { label: 'Product', value: nameInput.trim() || 'Not provided' },
            { label: 'SKU', value: skuInput.trim() || 'Not provided', mono: true },
            { label: 'Result', value: 'A draft product with one variant is created in your store' },
          ]}
          title="Add product"
        >
          {createOutcome?.status === 'success' && createdProductId ? (
            <div className="grid gap-2">
              <p className="text-xs text-muted-foreground">
                Open the product detail to edit details, pricing, or publish it.
              </p>
              <MerchantButton
                type="button"
                variant="outline"
                onClick={() => {
                  closeCreate(false);
                  void navigate(`/products/${encodeURIComponent(createdProductId)}`);
                }}
              >
                Open product detail
              </MerchantButton>
            </div>
          ) : (
            <div className="space-y-4">
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="create-product-name">
                  Product name
                </FieldLabel>
                <Input
                  className="min-h-11 sm:min-h-7"
                  disabled={createMutation.isPending}
                  id="create-product-name"
                  onChange={(event) => setNameInput(event.target.value)}
                  placeholder="Brake pads, oil filter, clutch kit"
                  value={nameInput}
                />
              </Field>
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="create-product-description">
                  Description
                </FieldLabel>
                <Textarea
                  className="min-h-24"
                  disabled={createMutation.isPending}
                  id="create-product-description"
                  onChange={(event) => setDescriptionInput(event.target.value)}
                  placeholder="Optional"
                  value={descriptionInput}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="create-variant-name">
                    Variant name
                  </FieldLabel>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    disabled={createMutation.isPending}
                    id="create-variant-name"
                    onChange={(event) => setVariantNameInput(event.target.value)}
                    placeholder="Standard"
                    value={variantNameInput}
                  />
                </Field>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="create-variant-sku">
                    SKU
                  </FieldLabel>
                  <Input
                    className="min-h-11 font-mono sm:min-h-7"
                    disabled={createMutation.isPending}
                    id="create-variant-sku"
                    onChange={(event) => setSkuInput(event.target.value)}
                    placeholder="BP-STD-001"
                    value={skuInput}
                  />
                </Field>
                <div className="grid gap-2 sm:col-span-2">
                  {pricingPolicyQuery.data ? (
                    <VatPriceEntry
                      key="create-variant-price"
                      policy={pricingPolicyQuery.data}
                      disabled={createMutation.isPending}
                      inputId="create-variant-price"
                      onResolutionChange={setPriceResolution}
                    />
                  ) : pricingPolicyQuery.isError ? (
                    <div className="rounded-lg border border-border p-3" role="alert">
                      <p className="text-xs font-medium">Pricing policy unavailable</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Prices cannot be entered safely without knowing how tax applies.
                      </p>
                      <button
                        type="button"
                        onClick={() => void pricingPolicyQuery.refetch()}
                        className="mt-2 min-h-9 rounded-md border border-border px-3 text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
                      >
                        Try again
                      </button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Loading pricing policy…</p>
                  )}
                </div>
                {canInitializeInventory ? (
                  <Field className="grid gap-2">
                    <FieldLabel className="text-xs font-medium" htmlFor="create-variant-stock">
                      Opening stock
                    </FieldLabel>
                    <Input
                      className="min-h-11 sm:min-h-7"
                      disabled={createMutation.isPending}
                      id="create-variant-stock"
                      inputMode="numeric"
                      onChange={(event) => setStockInput(event.target.value)}
                      placeholder="Leave empty if untracked"
                      value={stockInput}
                      aria-describedby="create-variant-stock-help"
                    />
                    <FieldDescription id="create-variant-stock-help">
                      Initializes operational inventory once with this quantity. Leave empty to keep
                      the variant untracked. Untracked variants cannot be purchased. Later changes
                      go through inventory management.
                    </FieldDescription>
                  </Field>
                ) : null}
              </div>
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="create-product-reason">
                  Reason
                </FieldLabel>
                <Textarea
                  aria-describedby="create-product-reason-help"
                  className="min-h-24"
                  disabled={createMutation.isPending}
                  id="create-product-reason"
                  onChange={(event) => setReasonInput(event.target.value)}
                  placeholder="Enter a reason"
                  value={reasonInput}
                />
                <FieldDescription id="create-product-reason-help">
                  At least 10 characters. Saved in the audit trail.
                </FieldDescription>
              </Field>
            </div>
          )}
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
