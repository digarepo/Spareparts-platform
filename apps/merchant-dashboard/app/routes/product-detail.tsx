/**
 * Defines the tenant product detail and edit route.
 *
 * @remarks
 * - **Scope:** merchant-dashboard product detail (TENANTUI11-051).
 * - **Authority:** validated canonical `/catalog/products/:productId` responses.
 * - **Invariants:** mutations are permission-gated, input-validated, end in
 *   audit receipts, and are suppressed while the detail data is degraded.
 */

import { useState } from 'react';
import { useParams } from 'react-router';
import { CircleCheck, CircleOff, Package, Pencil, RefreshCw, Tags } from 'lucide-react';

import { ActivityTimestamp, Badge, FieldDescription, Input, Textarea } from '@spareparts/ui';

import type { Route } from './+types/product-detail';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import {
  CopyableId,
  DetailItem,
  MerchantCard,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { MerchantDataDegradedBanner } from '../components/states/merchant-data-degraded-banner';
import { ProductMediaSection } from '../components/catalog/product-media-section';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { formatMoney } from '../lib/format';
import { statusVariant } from '../lib/status';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import {
  merchantProductDetailQueryOptions,
  useMerchantProductDetailQuery,
  useMerchantProductUpdateMutation,
  useMerchantVariantCreateMutation,
  type MerchantProductDetail,
} from '../lib/catalog';

/**
 * Provides document metadata for the product detail route.
 */
export function meta(_: Route.MetaArgs) {
  return [{ title: 'Product detail · Spareparts merchant' }];
}

/**
 * Prefetches the product detail query.
 */
export const clientLoader = createMerchantPrefetchLoader((args) => {
  const productId = args.params['productId'] ?? '';
  return { warmup: productId ? [merchantProductDetailQueryOptions(productId)] : [] };
});

type EditTarget =
  | { kind: 'details' }
  | { kind: 'variant'; variantId: string; sku: string }
  | { kind: 'variant-create' }
  | { kind: 'status'; nextStatus: 'draft' | 'published' | 'inactive' };

function formatStatusLabel(status: string) {
  return status.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function mutationFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your account does not have the required catalog action permission.'
        : error.status === 409 || error.status === 422
          ? `${error.message} No change was applied.`
          : 'The change could not be completed. Nothing was modified.';
    return {
      status: 'error',
      title: 'Change failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Change failed',
    description: 'The request could not be completed. Nothing was modified.',
  };
}

/**
 * Renders the tenant product detail with governed edit surfaces.
 */
export default function ProductDetailRoute() {
  const params = useParams();
  const productId = params['productId'] ?? '';
  const { state: authState } = useMerchantAuth();
  const detailQuery = useMerchantProductDetailQuery(productId);
  const updateMutation = useMerchantProductUpdateMutation(productId);
  const createVariantMutation = useMerchantVariantCreateMutation(productId);

  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [reason, setReason] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [skuInput, setSkuInput] = useState('');
  const [variantNameInput, setVariantNameInput] = useState('');
  const [stockInput, setStockInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const product = detailQuery.data;
  const degradation = evaluateAdminDataDegradation(
    detailQuery.isError ? detailQuery.error : undefined,
    Boolean(product),
  );
  const mutationsSuppressed = degradation.mode !== 'none';
  const canEdit =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'catalog');
  const reasonValid = reason.trim().length >= 10;

  function openEdit(target: EditTarget, current: MerchantProductDetail) {
    setEditTarget(target);
    setReason('');
    setOutcome(null);
    updateMutation.reset();
    if (target.kind === 'details') {
      setNameInput(current.name);
      setDescriptionInput(current.description ?? '');
    }
    if (target.kind === 'variant') {
      const variant = current.variants.find((entry) => entry.id === target.variantId);
      setPriceInput(variant?.price !== null && variant?.price !== undefined ? String(variant.price) : '');
      setStockInput(variant?.stock !== null && variant?.stock !== undefined ? String(variant.stock) : '');
    }
    if (target.kind === 'variant-create') {
      setSkuInput(''); setVariantNameInput(''); setPriceInput(''); setStockInput('');
    }
  }

  function closeEdit(open: boolean) {
    if (open) return;
    setEditTarget(null);
    setOutcome(null);
    updateMutation.reset();
  }

  function confirmEdit() {
    if (!editTarget || !reasonValid) return;
    if (editTarget.kind === 'details') {
      if (!nameInput.trim()) return;
      updateMutation.mutate(
        {
          name: nameInput.trim(),
          description: descriptionInput.trim() ? descriptionInput.trim() : null,
          reason: reason.trim(),
        },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Product updated',
              description: 'The product details were saved.',
              auditReference: result.auditReference,
              correlationId: result.correlationReference,
            }),
          onError: (error) => setOutcome(mutationFailureOutcome(error)),
        },
      );
    }
    if (editTarget.kind === 'variant') {
      const price = priceInput.trim() === '' ? null : Number(priceInput);
      const stock = stockInput.trim() === '' ? null : Number.parseInt(stockInput, 10);
      if (price !== null && (!Number.isFinite(price) || price < 0)) return;
      if (stock !== null && (!Number.isInteger(stock) || stock < 0)) return;
      updateMutation.mutate(
        {
          reason: reason.trim(),
          variants: [{ id: editTarget.variantId, price, stock }],
        },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Pricing updated',
              description: 'The variant pricing was saved.',
              auditReference: result.auditReference,
              correlationId: result.correlationReference,
            }),
          onError: (error) => setOutcome(mutationFailureOutcome(error)),
        },
      );
    }
    if (editTarget.kind === 'variant-create') {
      const price = priceInput.trim() === '' ? null : Number(priceInput);
      const stock = stockInput.trim() === '' ? null : Number.parseInt(stockInput, 10);
      if (!skuInput.trim() || !variantNameInput.trim()) return;
      if (price !== null && (!Number.isFinite(price) || price < 0)) return;
      if (stock !== null && (!Number.isInteger(stock) || stock < 0)) return;
      createVariantMutation.mutate({ sku: skuInput.trim(), name: variantNameInput.trim(), price, stock, reason: reason.trim() }, {
        onSuccess: (result) => setOutcome({ status: 'success', title: 'Variant added', description: 'The sellable variant was added to the product.', auditReference: result.auditReference, correlationId: result.correlationReference }),
        onError: (error) => setOutcome(mutationFailureOutcome(error)),
      });
    }
    if (editTarget.kind === 'status') {
      updateMutation.mutate(
        { status: editTarget.nextStatus, reason: reason.trim() },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Status updated',
              description: `The product is now ${editTarget.nextStatus}.`,
              auditReference: result.auditReference,
              correlationId: result.correlationReference,
            }),
          onError: (error) => setOutcome(mutationFailureOutcome(error)),
        },
      );
    }
  }

  const editTitle =
    editTarget?.kind === 'details'
      ? 'Edit product details'
      : editTarget?.kind === 'variant'
        ? `Edit pricing for ${editTarget.sku}`
        : editTarget?.kind === 'variant-create'
          ? 'Add variant'
        : editTarget?.kind === 'status'
          ? `Mark product as ${editTarget.nextStatus}`
          : '';

  return (
    <MerchantPage>
      <MerchantPageHeader
        eyebrow="Store catalog"
        title={product?.name ?? 'Product detail'}
        description="Product details, pricing, and listing status."
        metadata={
          <>
            {product ? (
              <Badge variant={statusVariant(product.status)}>
                {product.status.replace(/\b\w/g, (letter) => letter.toUpperCase())}
              </Badge>
            ) : null}
            <MerchantLastRefreshed refreshedAt={detailQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <MerchantButton
            disabled={detailQuery.isFetching}
            onClick={() => void detailQuery.refetch()}
            type="button"
            variant="outline"
          >
            <RefreshCw
              aria-hidden="true"
              className={detailQuery.isFetching ? 'animate-spin' : undefined}
            />
            {detailQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </MerchantButton>
        }
      />

      {degradation.mode === 'stale' ? (
        <MerchantDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={detailQuery.dataUpdatedAt}
          onRetry={() => void detailQuery.refetch()}
        />
      ) : null}

      {detailQuery.isPending && !product ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground" role="status">
          Loading product…
        </div>
      ) : null}

      {detailQuery.isError && !product ? (
        <div className="rounded-xl border bg-card p-6 text-center" role="alert">
          <p className="font-medium">Product not available</p>
          <p className="mt-1 text-sm text-muted-foreground">
            The product does not exist in your store, or the service is temporarily unavailable.
          </p>
          <MerchantButton
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void detailQuery.refetch()}
          >
            Retry
          </MerchantButton>
        </div>
      ) : null}

      {product ? (
        <div className="grid gap-4">
          <MerchantSection
            title="Product details"
            description="Core catalog identity for this product."
          >
            <MerchantCard icon={<Package aria-hidden="true" />} title="Catalog identity">
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem label="Name" value={product.name} />
                <DetailItem
                  label="Slug"
                  value={
                    <code className="font-mono">{product.slug}</code>
                  }
                />
                <DetailItem
                  label="Description"
                  value={
                    product.description ?? (
                      <span className="text-muted-foreground">No description</span>
                    )
                  }
                />
                <DetailItem
                  label="Status"
                  value={
                    <Badge variant={statusVariant(product.status)}>
                      {formatStatusLabel(product.status)}
                    </Badge>
                  }
                />
                <DetailItem
                  label="Product ID"
                  value={<CopyableId value={product.id} label="product ID" />}
                />
                <DetailItem
                  label="Created"
                  value={<ActivityTimestamp value={product.createdAt} />}
                />
                <DetailItem
                  label="First published"
                  value={
                    product.publishedAt ? (
                      <ActivityTimestamp value={product.publishedAt} />
                    ) : (
                      <span className="text-muted-foreground">Not published yet</span>
                    )
                  }
                />
                <DetailItem
                  label="Last updated"
                  value={<ActivityTimestamp value={product.updatedAt} />}
                />
              </dl>
              {canEdit && !mutationsSuppressed ? (
                <div className="mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap">
                  <MerchantButton
                    className="w-full sm:w-auto"
                    type="button"
                    variant="outline"
                    onClick={() => openEdit({ kind: 'details' }, product)}
                  >
                    <Pencil aria-hidden="true" /> Edit details
                  </MerchantButton>
                  {product.status !== 'published' ? (
                    <MerchantButton
                      className="w-full sm:w-auto"
                      type="button"
                      onClick={() => openEdit({ kind: 'status', nextStatus: 'published' }, product)}
                    >
                      <CircleCheck aria-hidden="true" /> Publish product
                    </MerchantButton>
                  ) : (
                    <MerchantButton
                      className="w-full sm:w-auto"
                      type="button"
                      variant="destructive"
                      onClick={() => openEdit({ kind: 'status', nextStatus: 'inactive' }, product)}
                    >
                      <CircleOff aria-hidden="true" /> Deactivate product
                    </MerchantButton>
                  )}
                </div>
              ) : null}
            </MerchantCard>
          </MerchantSection>

          <MerchantSection
            title="Media"
            description="Product photos and videos in storefront display order. The first image is the primary visual."
          >
            <ProductMediaSection
              productId={product.id}
              media={product.media}
              canEdit={canEdit}
              mutationsSuppressed={mutationsSuppressed}
            />
          </MerchantSection>

          <MerchantSection
            title="Pricing and variants"
            description="Interim pricing per variant. A missing price means the item is not currently purchasable."
          >
            <MerchantCard icon={<Tags aria-hidden="true" />} title="Variants">
              <ul className="grid gap-2">
                {product.variants.map((variant) => (
                  <li
                    key={variant.id}
                    className="flex flex-col gap-3 rounded-lg border bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium">{variant.name}</p>
                      <code className="font-mono text-xs text-muted-foreground">{variant.sku}</code>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="font-medium tabular-nums">
                        {variant.price !== null
                          ? formatMoney(variant.price.toFixed(2), 'ETB')
                          : 'Not priced'}
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {variant.stock !== null ? `${variant.stock} in stock` : 'Stock not tracked'}
                      </span>
                      {canEdit && !mutationsSuppressed ? (
                        <MerchantButton
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            openEdit({ kind: 'variant', variantId: variant.id, sku: variant.sku }, product)
                          }
                        >
                          <Pencil aria-hidden="true" /> Edit pricing
                        </MerchantButton>
                      ) : null}
                    </div>
                  </li>
                ))}
                {product.variants.length === 0 ? (
                  <li className="text-xs text-muted-foreground">This product has no variants yet.</li>
                ) : null}
              </ul>
              {canEdit && !mutationsSuppressed ? (
                <div className="mt-4 border-t pt-4"><MerchantButton type="button" variant="outline" onClick={() => openEdit({ kind: 'variant-create' }, product)}>Add variant</MerchantButton></div>
              ) : null}
            </MerchantCard>
          </MerchantSection>

        </div>
      ) : null}

      {editTarget ? (
        <GovernanceActionDialog
          actionLabel="Save change"
          confirmDisabled={!reasonValid}
          description="This change is recorded in the catalog audit trail with your reason."
          isSubmitting={updateMutation.isPending || createVariantMutation.isPending}
          onConfirm={confirmEdit}
          onOpenChange={closeEdit}
          open
          outcome={outcome}
          pendingLabel="Saving…"
          layout="columns"
          requiredPermission="act:catalog"
          scopeItems={[
            { label: 'Product', value: product?.name ?? '' },
            {
              label: 'Result',
              value:
                editTarget.kind === 'status'
                  ? `Product becomes ${editTarget.nextStatus}`
                  : editTarget.kind === 'variant'
                    ? 'Variant price and stock update immediately'
                    : 'Product details update immediately',
            },
          ]}
          title={editTitle}
        >
          <div className="space-y-4">
            {editTarget.kind === 'details' ? (
              <>
                <div className="grid gap-2">
                  <label className="text-xs font-medium" htmlFor="product-name-input">
                    Product name
                  </label>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    disabled={updateMutation.isPending}
                    id="product-name-input"
                    onChange={(event) => setNameInput(event.target.value)}
                    value={nameInput}
                  />
                </div>
                <div className="grid gap-2">
                  <label className="text-xs font-medium" htmlFor="product-description-input">
                    Description
                  </label>
                  <Textarea
                    className="min-h-24"
                    disabled={updateMutation.isPending}
                    id="product-description-input"
                    onChange={(event) => setDescriptionInput(event.target.value)}
                    value={descriptionInput}
                  />
                </div>
              </>
            ) : null}
            {editTarget.kind === 'variant-create' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="variant-sku-input">SKU</label><Input className="min-h-11 sm:min-h-7" id="variant-sku-input" onChange={(event) => setSkuInput(event.target.value)} value={skuInput} /></div>
                <div className="grid gap-2"><label className="text-xs font-medium" htmlFor="variant-name-input">Variant name</label><Input className="min-h-11 sm:min-h-7" id="variant-name-input" onChange={(event) => setVariantNameInput(event.target.value)} value={variantNameInput} /></div>
              </div>
            ) : null}
            {editTarget.kind === 'variant' || editTarget.kind === 'variant-create' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <label className="text-xs font-medium" htmlFor="variant-price-input">
                    Price (ETB)
                  </label>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    disabled={updateMutation.isPending}
                    id="variant-price-input"
                    inputMode="decimal"
                    onChange={(event) => setPriceInput(event.target.value)}
                    placeholder="Leave empty to mark as not priced"
                    value={priceInput}
                  />
                </div>
                <div className="grid gap-2">
                  <label className="text-xs font-medium" htmlFor="variant-stock-input">
                    Stock hint
                  </label>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    disabled={updateMutation.isPending}
                    id="variant-stock-input"
                    inputMode="numeric"
                    onChange={(event) => setStockInput(event.target.value)}
                    placeholder="Leave empty if untracked"
                    value={stockInput}
                  />
                </div>
              </div>
            ) : null}
            <div className="grid gap-2">
              <label className="text-xs font-medium" htmlFor="product-edit-reason">
                Governance reason
              </label>
              <Textarea
                aria-describedby="product-edit-reason-help"
                className="min-h-24"
                disabled={updateMutation.isPending}
                id="product-edit-reason"
                onChange={(event) => setReason(event.target.value)}
                placeholder="Enter a reason"
                value={reason}
              />
              <FieldDescription id="product-edit-reason-help">
                At least 10 characters. Saved in the audit trail.
              </FieldDescription>
            </div>
          </div>
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
