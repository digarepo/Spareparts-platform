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
import { CircleCheck, CircleOff, ListTree, Package, Pencil, RefreshCw, Tags } from 'lucide-react';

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
import { PublishReadinessCard } from '../components/catalog/publish-readiness';
import { ProductFitmentSection } from '../components/catalog/product-fitment-section';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { formatMoney } from '../lib/format';
import { statusVariant } from '../lib/status';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import {
  merchantProductDetailQueryOptions,
  useMerchantProductDetailQuery,
  useMerchantPricingPolicyQuery,
  useMerchantProductUpdateMutation,
  useMerchantVariantCreateMutation,
  useMerchantTaxonomyListQuery,
  useMerchantProductClassificationsQuery,
  useMerchantClassificationAssignMutation,
  useMerchantClassificationUnassignMutation,
  type MerchantProductDetail,
} from '../lib/catalog';
import { VatPriceEntry } from '../components/catalog/vat-price-entry';

/**
 * Provides document metadata for the product detail route.
 */
export function meta(_: Route.MetaArgs) {
  return [{ title: 'Product detail · LeMekina merchant' }];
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
  | { kind: 'classification-add' }
  | { kind: 'classification-remove'; taxonomyId: string; label: string }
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
  const pricingPolicyQuery = useMerchantPricingPolicyQuery();
  const updateMutation = useMerchantProductUpdateMutation(productId);
  const createVariantMutation = useMerchantVariantCreateMutation(productId);
  const taxonomyQuery = useMerchantTaxonomyListQuery();
  const classificationsQuery = useMerchantProductClassificationsQuery(productId);
  const assignClassificationMutation = useMerchantClassificationAssignMutation(productId);
  const unassignClassificationMutation = useMerchantClassificationUnassignMutation(productId);

  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [reason, setReason] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [priceResolution, setPriceResolution] = useState<{
    storedPrice: string | null;
    isValid: boolean;
  }>({ storedPrice: null, isValid: true });
  const [skuInput, setSkuInput] = useState('');
  const [variantNameInput, setVariantNameInput] = useState('');
  const [stockInput, setStockInput] = useState('');
  const [selectedTaxonomyId, setSelectedTaxonomyId] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<{
    name: string;
    description: string;
    price: string;
  } | null>(null);
  const [discardArmed, setDiscardArmed] = useState(false);

  const product = detailQuery.data;
  const degradation = evaluateAdminDataDegradation(
    detailQuery.isError ? detailQuery.error : undefined,
    Boolean(product),
  );
  const mutationsSuppressed = degradation.mode !== 'none';
  const canEdit =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'catalog');
  const canInitializeInventory =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'inventory');
  const reasonValid = reason.trim().length >= 10;
  const taxonomies = taxonomyQuery.data?.taxonomies ?? [];
  const classifications = classificationsQuery.data?.assignments ?? [];
  const taxonomyById = new Map(taxonomies.map((taxonomy) => [taxonomy.id, taxonomy]));
  const assignedTaxonomyIds = new Set(classifications.map((assignment) => assignment.taxonomyId));
  const availableTaxonomies = taxonomies.filter(
    (taxonomy) => !assignedTaxonomyIds.has(taxonomy.id),
  );
  const catalogMutationPending =
    updateMutation.isPending ||
    createVariantMutation.isPending ||
    assignClassificationMutation.isPending ||
    unassignClassificationMutation.isPending;

  function openEdit(target: EditTarget, current: MerchantProductDetail) {
    setEditTarget(target);
    setReason('');
    setOutcome(null);
    setPriceResolution({ storedPrice: null, isValid: true });
    updateMutation.reset();
    createVariantMutation.reset();
    assignClassificationMutation.reset();
    unassignClassificationMutation.reset();
    setDiscardArmed(false);
    if (target.kind === 'details') {
      setNameInput(current.name);
      setDescriptionInput(current.description ?? '');
      setInitialSnapshot({
        name: current.name,
        description: current.description ?? '',
        price: '',
      });
    }
    if (target.kind === 'variant') {
      const variant = current.variants.find((entry) => entry.id === target.variantId);
      const originalPrice =
        variant?.price !== null && variant?.price !== undefined ? String(variant.price) : '';
      setPriceInput(originalPrice);
      setInitialSnapshot({ name: '', description: '', price: originalPrice });
    }
    if (target.kind === 'variant-create') {
      setSkuInput('');
      setVariantNameInput('');
      setPriceInput('');
      setStockInput('');
      setInitialSnapshot({ name: '', description: '', price: '' });
    }
  }

  /**
   * Whether unsaved input would be lost by closing. The check compares the
   * current inputs with the snapshot captured when the dialog opened; the
   * variant-create kind treats any entered content as work worth keeping.
   */
  function hasUnsavedWork(): boolean {
    if (!editTarget || !initialSnapshot) return false;
    if (editTarget.kind === 'details') {
      return (
        nameInput !== initialSnapshot.name || descriptionInput !== initialSnapshot.description
      );
    }
    if (editTarget.kind === 'variant') {
      // Price editing flows through the VAT entry resolution, not the raw
      // input state: compare the resolved stored price with the opening value
      // numerically so representation differences never false-positive.
      const current = priceResolution.storedPrice;
      if (current === null || current === '') return initialSnapshot.price !== '';
      if (initialSnapshot.price === '') return true;
      const currentNumber = Number(current);
      const initialNumber = Number(initialSnapshot.price);
      if (!Number.isFinite(currentNumber) || !Number.isFinite(initialNumber)) {
        return current !== initialSnapshot.price;
      }
      return Math.abs(currentNumber - initialNumber) > 0.0001;
    }
    if (editTarget.kind === 'variant-create') {
      return Boolean(skuInput.trim() || variantNameInput.trim() || stockInput.trim());
    }
    return false;
  }

  function closeEdit(open: boolean) {
    if (open) return;
    if (hasUnsavedWork() && !discardArmed && outcome?.status !== 'success') {
      // The first close attempt with unsaved input does not close: it arms an
      // explicit discard confirmation so a stray tap never destroys work.
      setDiscardArmed(true);
      return;
    }
    setEditTarget(null);
    setOutcome(null);
    setDiscardArmed(false);
    updateMutation.reset();
    createVariantMutation.reset();
    assignClassificationMutation.reset();
    unassignClassificationMutation.reset();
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
      if (!priceResolution.isValid) return;
      const price = priceResolution.storedPrice === null ? null : Number(priceResolution.storedPrice);
      if (price !== null && (!Number.isFinite(price) || price < 0)) return;
      updateMutation.mutate(
        {
          reason: reason.trim(),
          variants: [{ id: editTarget.variantId, price }],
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
      if (!priceResolution.isValid) return;
      const price = priceResolution.storedPrice === null ? null : Number(priceResolution.storedPrice);
      const openingStock =
        canInitializeInventory && stockInput.trim() !== '' ? Number.parseInt(stockInput, 10) : null;
      if (!skuInput.trim() || !variantNameInput.trim()) return;
      if (price !== null && (!Number.isFinite(price) || price < 0)) return;
      if (openingStock !== null && (!Number.isInteger(openingStock) || openingStock < 0)) return;
      createVariantMutation.mutate(
        {
          sku: skuInput.trim(),
          name: variantNameInput.trim(),
          price,
          openingStock,
          reason: reason.trim(),
        },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Variant added',
              description: 'The sellable variant was added to the product.',
              auditReference: result.auditReference,
              correlationId: result.correlationReference,
            }),
          onError: (error) => setOutcome(mutationFailureOutcome(error)),
        },
      );
    }
    if (editTarget.kind === 'classification-add') {
      if (!selectedTaxonomyId) return;
      assignClassificationMutation.mutate(
        { taxonomyId: selectedTaxonomyId, reason: reason.trim() },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Classification added',
              description: 'The product classification was saved.',
              auditReference: result.auditReference,
            }),
          onError: (error) => setOutcome(mutationFailureOutcome(error)),
        },
      );
    }
    if (editTarget.kind === 'classification-remove') {
      unassignClassificationMutation.mutate(
        { taxonomyId: editTarget.taxonomyId, reason: reason.trim() },
        {
          onSuccess: (result) =>
            setOutcome({
              status: 'success',
              title: 'Classification removed',
              description: 'The product classification was removed.',
              auditReference: result.auditReference,
              correlationId: result.correlationReference,
            }),
          onError: (error) => setOutcome(mutationFailureOutcome(error)),
        },
      );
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
          : editTarget?.kind === 'classification-add'
            ? 'Add classification'
            : editTarget?.kind === 'classification-remove'
              ? `Remove ${editTarget.label}`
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
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading product…
        </div>
      ) : null}

      {detailQuery.isError && !product ? (
        <div className="rounded-xl border bg-card p-6 text-center" role="alert">
          <p className="text-sm font-medium">Product not available</p>
          <p className="mt-1 text-xs text-muted-foreground">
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
          {product.status !== 'published' ? (
            <PublishReadinessCard product={product} />
          ) : null}
          <MerchantSection
            title="Product details"
            description="Core catalog identity for this product."
            id="product-details"
          >
            <MerchantCard icon={<Package aria-hidden="true" />} title="Catalog identity">
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem label="Name" value={product.name} />
                <DetailItem
                  label="Slug"
                  value={<code className="font-mono">{product.slug}</code>}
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
            title="Classification"
            description="Optional navigation categories. Classification affects discovery only, not pricing, stock, or publication."
          >
            <MerchantCard icon={<ListTree aria-hidden="true" />} title="Product categories">
              {classificationsQuery.isPending ? (
                <p className="text-xs text-muted-foreground" role="status">
                  Loading classifications…
                </p>
              ) : null}
              {classificationsQuery.isError ? (
                <p className="text-xs text-destructive" role="alert">
                  Classifications are unavailable. Product details remain usable, but classification
                  changes are suppressed.
                </p>
              ) : null}
              {!classificationsQuery.isPending && !classificationsQuery.isError ? (
                <ul className="grid gap-2">
                  {classifications.map((assignment) => {
                    const taxonomy = taxonomyById.get(assignment.taxonomyId);
                    return (
                      <li
                        key={assignment.taxonomyId}
                        className="flex flex-col gap-3 rounded-lg border bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium">
                            {taxonomy?.label ?? 'Unavailable category'}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {taxonomy?.isPlatformOwned ? 'Platform taxonomy' : 'Store taxonomy'} ·
                            assigned <ActivityTimestamp value={assignment.assignedAt} />
                          </p>
                        </div>
                        {canEdit && !mutationsSuppressed ? (
                          <MerchantButton
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              openEdit(
                                {
                                  kind: 'classification-remove',
                                  taxonomyId: assignment.taxonomyId,
                                  label: taxonomy?.label ?? 'classification',
                                },
                                product,
                              )
                            }
                          >
                            Remove
                          </MerchantButton>
                        ) : null}
                      </li>
                    );
                  })}
                  {classifications.length === 0 ? (
                    <li className="text-xs text-muted-foreground">
                      This product is not classified. Classification is optional.
                    </li>
                  ) : null}
                </ul>
              ) : null}
              {canEdit && !mutationsSuppressed && !classificationsQuery.isError ? (
                <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <Field className="grid gap-2">
                    <FieldLabel className="text-xs font-medium" htmlFor="classification-select">
                      Available category
                    </FieldLabel>
                    <Select value={selectedTaxonomyId} onValueChange={setSelectedTaxonomyId}>
                      <SelectTrigger
                        id="classification-select"
                        className="min-h-11 w-full sm:min-h-7"
                      >
                        <SelectValue placeholder="Select a category" />
                      </SelectTrigger>
                      <SelectContent>
                        {availableTaxonomies.map((taxonomy) => (
                          <SelectItem key={taxonomy.id} value={taxonomy.id}>
                            {taxonomy.label}
                            {taxonomy.isPlatformOwned ? ' (platform)' : ' (store)'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {taxonomyQuery.isPending ? (
                      <p className="text-xs text-muted-foreground">Loading categories…</p>
                    ) : null}
                    {taxonomyQuery.isError ? (
                      <p className="text-xs text-destructive" role="alert">
                        Categories could not be loaded. Check your connection and try again.
                      </p>
                    ) : null}
                    {!taxonomyQuery.isPending &&
                    !taxonomyQuery.isError &&
                    taxonomies.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No categories exist yet. The platform has not established shared categories,
                        so classification is unavailable for every product right now.
                      </p>
                    ) : null}
                    {!taxonomyQuery.isPending &&
                    !taxonomyQuery.isError &&
                    taxonomies.length > 0 &&
                    availableTaxonomies.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Every visible category is already assigned.
                      </p>
                    ) : null}
                  </Field>
                  <MerchantButton
                    type="button"
                    variant="outline"
                    disabled={!selectedTaxonomyId}
                    onClick={() => openEdit({ kind: 'classification-add' }, product)}
                  >
                    Add classification
                  </MerchantButton>
                </div>
              ) : null}
            </MerchantCard>
          </MerchantSection>

          <MerchantSection
            title="Media"
            description="Product photos and videos in storefront display order. The first image is the primary visual."
            id="product-media"
          >
            <ProductMediaSection
              productId={product.id}
              media={product.media}
              canEdit={canEdit}
              mutationsSuppressed={mutationsSuppressed}
            />
          </MerchantSection>

          <MerchantSection
            title="Vehicle fitment"
            description="Declared compatibility with shared vehicle definitions. Declarations are yours alone: buyers see a declared fit, a declared exclusion, or compatibility not confirmed. Absence of a declaration is never shown as incompatibility."
          >
            <ProductFitmentSection
              productId={product.id}
              canEdit={canEdit}
              mutationsSuppressed={mutationsSuppressed}
            />
          </MerchantSection>

          <MerchantSection
            title="Pricing and variants"
            id="product-variants"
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
                        {!variant.availability.tracked
                          ? 'Stock not tracked'
                          : !variant.availability.sellable
                            ? 'Tracked, not sellable'
                            : variant.availability.quantity === 0
                              ? 'Out of stock'
                              : `${variant.availability.quantity} in stock`}
                      </span>
                      {canEdit && !mutationsSuppressed ? (
                        <MerchantButton
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            openEdit(
                              { kind: 'variant', variantId: variant.id, sku: variant.sku },
                              product,
                            )
                          }
                        >
                          <Pencil aria-hidden="true" /> Edit pricing
                        </MerchantButton>
                      ) : null}
                    </div>
                  </li>
                ))}
                {product.variants.length === 0 ? (
                  <li className="text-xs text-muted-foreground">
                    This product has no variants yet.
                  </li>
                ) : null}
              </ul>
              {canEdit && !mutationsSuppressed ? (
                <div className="mt-4 border-t pt-4">
                  <MerchantButton
                    type="button"
                    variant="outline"
                    onClick={() => openEdit({ kind: 'variant-create' }, product)}
                  >
                    Add variant
                  </MerchantButton>
                </div>
              ) : null}
            </MerchantCard>
          </MerchantSection>
        </div>
      ) : null}

      {editTarget ? (
        <GovernanceActionDialog
          actionLabel="Save change"
          confirmDisabled={
            !reasonValid || (editTarget.kind === 'classification-add' && !selectedTaxonomyId)
          }
          description="This change is recorded in the catalog audit trail with your reason."
          isSubmitting={catalogMutationPending}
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
                  : editTarget.kind === 'variant' || editTarget.kind === 'variant-create'
                    ? 'Variant details update immediately'
                    : editTarget.kind === 'classification-add' ||
                        editTarget.kind === 'classification-remove'
                      ? 'Navigation classification updates immediately'
                      : 'Product details update immediately',
            },
          ]}
          title={editTitle}
        >
          <div className="space-y-4">
            {discardArmed ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40" role="alert">
                <p className="text-xs font-medium">You have unsaved changes</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Closing now discards what you entered.
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDiscardArmed(false)}
                    className="min-h-9 flex-1 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDiscardArmed(false);
                      setEditTarget(null);
                      setOutcome(null);
                      updateMutation.reset();
                      createVariantMutation.reset();
                      assignClassificationMutation.reset();
                      unassignClassificationMutation.reset();
                    }}
                    className="min-h-9 flex-1 rounded-md border border-border px-3 text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
                  >
                    Discard changes
                  </button>
                </div>
              </div>
            ) : null}
            {editTarget.kind === 'details' ? (
              <>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="product-name-input">
                    Product name
                  </FieldLabel>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    disabled={catalogMutationPending}
                    id="product-name-input"
                    onChange={(event) => setNameInput(event.target.value)}
                    value={nameInput}
                  />
                </Field>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="product-description-input">
                    Description
                  </FieldLabel>
                  <Textarea
                    className="min-h-24"
                    disabled={catalogMutationPending}
                    id="product-description-input"
                    onChange={(event) => setDescriptionInput(event.target.value)}
                    value={descriptionInput}
                  />
                </Field>
              </>
            ) : null}
            {editTarget.kind === 'variant-create' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="variant-sku-input">
                    SKU
                  </FieldLabel>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    id="variant-sku-input"
                    onChange={(event) => setSkuInput(event.target.value)}
                    value={skuInput}
                  />
                </Field>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="variant-name-input">
                    Variant name
                  </FieldLabel>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    id="variant-name-input"
                    onChange={(event) => setVariantNameInput(event.target.value)}
                    value={variantNameInput}
                  />
                </Field>
              </div>
            ) : null}
            {editTarget.kind === 'variant' || editTarget.kind === 'variant-create' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  {pricingPolicyQuery.data ? (
                    <VatPriceEntry
                      key={`${editTarget.kind}-${
                        editTarget.kind === 'variant' ? editTarget.variantId : 'new'
                      }`}
                      policy={pricingPolicyQuery.data}
                      initialStoredPrice={
                        editTarget.kind === 'variant' && priceInput !== '' ? priceInput : null
                      }
                      disabled={catalogMutationPending}
                      inputId="variant-price-input"
                      onResolutionChange={setPriceResolution}
                    />
                  ) : pricingPolicyQuery.isError ? (
                    <div className="rounded-lg border border-border p-3" role="alert">
                      <p className="text-xs font-medium">Pricing policy unavailable</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Prices cannot be entered safely without knowing how tax applies. No guessed
                        treatment is used.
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
                {editTarget.kind === 'variant-create' && canInitializeInventory ? (
                  <Field className="grid gap-2">
                    <FieldLabel className="text-xs font-medium" htmlFor="variant-stock-input">
                      Opening stock
                    </FieldLabel>
                    <Input
                      className="min-h-11 sm:min-h-7"
                      disabled={catalogMutationPending}
                      id="variant-stock-input"
                      inputMode="numeric"
                      onChange={(event) => setStockInput(event.target.value)}
                      placeholder="Leave empty if untracked"
                      value={stockInput}
                      aria-describedby="variant-opening-stock-help"
                    />
                    <FieldDescription id="variant-opening-stock-help">
                      Initializes operational inventory once with this quantity. Leave empty to keep
                      the variant untracked. Later changes go through inventory management.
                    </FieldDescription>
                  </Field>
                ) : null}
              </div>
            ) : null}
            {editTarget.kind === 'variant-create' && !canInitializeInventory ? (
              <FieldDescription>
                Your account cannot initialize inventory, so the variant will be created untracked.
                An inventory manager can start tracking it from inventory management.
              </FieldDescription>
            ) : null}
            {editTarget.kind === 'classification-add' ? (
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="classification-dialog-select">
                  Category
                </FieldLabel>
                <Select
                  value={selectedTaxonomyId}
                  onValueChange={setSelectedTaxonomyId}
                  disabled={assignClassificationMutation.isPending}
                >
                  <SelectTrigger
                    id="classification-dialog-select"
                    className="min-h-11 w-full sm:min-h-7"
                  >
                    <SelectValue placeholder="Select a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableTaxonomies.map((taxonomy) => (
                      <SelectItem key={taxonomy.id} value={taxonomy.id}>
                        {taxonomy.label}
                        {taxonomy.isPlatformOwned ? ' (platform)' : ' (store)'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  Classification changes where the product appears in navigation. It does not change
                  identity, pricing, stock, or publication.
                </FieldDescription>
              </Field>
            ) : null}
            {editTarget.kind === 'classification-remove' ? (
              <p className="text-xs text-muted-foreground">
                Removing this classification changes navigation placement only. Historical
                classification remains reconstructable in the audit trail.
              </p>
            ) : null}
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="product-edit-reason">
                Reason
              </FieldLabel>
              <Textarea
                aria-describedby="product-edit-reason-help"
                className="min-h-24"
                disabled={catalogMutationPending}
                id="product-edit-reason"
                onChange={(event) => setReason(event.target.value)}
                placeholder="Enter a reason"
                value={reason}
              />
              <FieldDescription id="product-edit-reason-help">
                At least 10 characters. Saved in the audit trail.
              </FieldDescription>
            </Field>
          </div>
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
