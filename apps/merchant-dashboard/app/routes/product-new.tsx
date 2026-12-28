/**
 * Addressable product creation route.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/products/new`, mobile-first and desktop
 *   usable. Replaces the modal creation dialog so the workflow is a real
 *   page: shareable, survives refresh semantics, and never traps the user in
 *   a cramped dialog under the software keyboard.
 * - **Authority:** the product create mutation and pricing policy; nothing is
 *   written until Create is confirmed and the server accepts.
 * - **Invariants:** inputs stay at least 16px on mobile so iOS never zooms;
 *   the Cancel/Create action bar rides the visual viewport via the shared
 *   footer host; dirty navigation is guarded so entered work is not lost
 *   silently.
 */

import { useCallback, useMemo, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';

import { ContextActionBar } from '@spareparts/ui/components/ui/context-action-bar';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import type { Route } from './+types/product-new';

import { MerchantMobileFooter } from '../components/layout/mobile-shell-footer';
import { MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { VatPriceEntry } from '../components/catalog/vat-price-entry';
import { getMerchantRouteMeta } from '../lib/navigation';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import {
  useMerchantPricingPolicyQuery,
  useMerchantProductCreateMutation,
} from '../lib/catalog';

/**
 * Provides document metadata for the product creation route.
 */
export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('product-new');
}

/**
 * Renders the addressable product creation workflow.
 */
export default function ProductNewRoute() {
  const navigate = useNavigate();
  const { state: authState } = useMerchantAuth();
  const createMutation = useMerchantProductCreateMutation();
  const pricingPolicyQuery = useMerchantPricingPolicyQuery();

  const [nameInput, setNameInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [variantNameInput, setVariantNameInput] = useState('');
  const [skuInput, setSkuInput] = useState('');
  const [priceResolution, setPriceResolution] = useState<{
    storedPrice: string | null;
    isValid: boolean;
  }>({ storedPrice: null, isValid: true });
  const [stockInput, setStockInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');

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
    canCreate &&
    nameInput.trim().length > 0 &&
    variantNameInput.trim().length > 0 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(skuInput.trim()) &&
    priceValid &&
    stockValid &&
    reasonInput.trim().length >= 10;

  const dirty = useMemo(
    () =>
      Boolean(
        nameInput.trim() ||
          descriptionInput.trim() ||
          variantNameInput.trim() ||
          skuInput.trim() ||
          priceResolution.storedPrice !== null ||
          stockInput.trim() ||
          reasonInput.trim(),
      ),
    [nameInput, descriptionInput, variantNameInput, skuInput, priceResolution, stockInput, reasonInput],
  );

  // Guard navigation away while there is entered work so an accidental back
  // gesture cannot silently discard the draft.
  const blocker = useBlocker(dirty && !createMutation.isPending);

  const cancel = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/products');
    }
  }, [navigate]);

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
          // The draft now exists; drop the dirty flag before navigating so
          // the blocker does not trap the success navigation.
          setNameInput('');
          void navigate(`/products/${encodeURIComponent(result.product.id)}`, {
            replace: true,
          });
        },
      },
    );
  }

  const failed = createMutation.isError;
  const failureDescription =
    failed && createMutation.error instanceof ApiError
      ? createMutation.error.status === 403
        ? 'Your account does not have the required catalog action permission.'
        : createMutation.error.status === 422
          ? `${createMutation.error.message} No product was created.`
          : 'The product could not be created. Nothing was saved.'
      : 'The request could not be completed. No product was created.';

  return (
    <MerchantPage>
      <MerchantPageHeader
        eyebrow="Store catalog"
        title="Add product"
        description="Products start as drafts. Publish from the product detail page when ready."
      />
      <MerchantSection title="Product details">
        {!canCreate ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
            <p className="text-sm font-medium">Catalog permission required</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Your account cannot create products. Ask an owner or administrator for access.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {failed ? (
              <div
                className="rounded-xl border border-destructive/40 bg-destructive/10 p-4"
                role="alert"
              >
                <p className="text-sm font-semibold">Product was not created</p>
                <p className="mt-1 text-sm text-muted-foreground">{failureDescription}</p>
              </div>
            ) : null}
            <Field className="grid gap-2">
              <FieldLabel htmlFor="create-product-name">Product name</FieldLabel>
              <Input
                autoComplete="off"
                className="min-h-11"
                disabled={createMutation.isPending}
                id="create-product-name"
                onChange={(event) => setNameInput(event.target.value)}
                placeholder="Brake pads, oil filter, clutch kit"
                value={nameInput}
              />
            </Field>
            <Field className="grid gap-2">
              <FieldLabel htmlFor="create-product-description">Description</FieldLabel>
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
                <FieldLabel htmlFor="create-variant-name">Variant name</FieldLabel>
                <Input
                  autoComplete="off"
                  className="min-h-11"
                  disabled={createMutation.isPending}
                  id="create-variant-name"
                  onChange={(event) => setVariantNameInput(event.target.value)}
                  placeholder="Standard"
                  value={variantNameInput}
                />
              </Field>
              <Field className="grid gap-2">
                <FieldLabel htmlFor="create-variant-sku">SKU</FieldLabel>
                <Input
                  autoComplete="off"
                  className="min-h-11 font-mono"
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
                  <FieldLabel htmlFor="create-variant-stock">Opening stock</FieldLabel>
                  <Input
                    aria-describedby="create-variant-stock-help"
                    autoComplete="off"
                    className="min-h-11"
                    disabled={createMutation.isPending}
                    id="create-variant-stock"
                    inputMode="numeric"
                    onChange={(event) => setStockInput(event.target.value)}
                    placeholder="Leave empty if untracked"
                    value={stockInput}
                  />
                  <FieldDescription id="create-variant-stock-help">
                    Initializes operational inventory once with this quantity. Leave empty to keep
                    the variant untracked. Later changes go through inventory management.
                  </FieldDescription>
                </Field>
              ) : null}
            </div>
            <Field className="grid gap-2">
              <FieldLabel htmlFor="create-product-reason">Reason</FieldLabel>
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
      </MerchantSection>

      {canCreate ? (
        <MerchantMobileFooter>
          <ContextActionBar
            action={
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={cancel}
                  disabled={createMutation.isPending}
                  className="min-h-12 flex-1 rounded-xl border border-border bg-card text-base font-semibold outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmCreate}
                  disabled={!createValid || createMutation.isPending}
                  className="min-h-12 flex-[2] rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-50"
                >
                  {createMutation.isPending ? 'Creating…' : 'Create product'}
                </button>
              </div>
            }
            hint="A draft product with one variant is created. Nothing is written until you confirm."
          />
        </MerchantMobileFooter>
      ) : null}

      {blocker.state === 'blocked' ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-background/80 p-4"
          role="alertdialog"
          aria-label="Discard entered work"
        >
          <div className="w-full max-w-sm rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-semibold">Discard this product?</p>
            <p className="mt-1 text-sm text-muted-foreground">
              The details you entered will be lost. Nothing has been saved yet.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => blocker.reset?.()}
                className="min-h-11 flex-1 rounded-lg border border-border text-sm font-semibold outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => blocker.proceed?.()}
                className="min-h-11 flex-1 rounded-lg bg-destructive text-sm font-semibold text-destructive-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </MerchantPage>
  );
}
