/**
 * Guided receive-stock workspace.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/inventory/receive`, the mobile-first task
 *   surface reached from inventory rows and the dashboard quick action.
 * - **Authority:** stock mutations go through the governed inventory
 *   adjustment boundary only; quantities come from the operational contract.
 * - **Invariants:** selection, quantity, review and confirmation are separate
 *   steps; the effect on stock is visible before committing; failure copy is
 *   honest that the merchant must verify current stock before retrying,
 *   because adjustments carry no client idempotency identity.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Loader2 } from 'lucide-react';

import { ContextActionBar } from '@spareparts/ui/components/ui/context-action-bar';

import {
  useMerchantInventoryAdjustmentMutation,
  type MerchantInventoryItem,
} from '../lib/inventory';
import { MerchantMobileFooter } from '../components/layout/mobile-shell-footer';
import {
  useVariantSelection,
  VariantSelectStep,
} from '../components/inventory/variant-selection';

type Step = 'select' | 'quantity' | 'review' | 'done';

function units(value: number): string {
  return value.toLocaleString();
}

function parseWhole(value: string): number {
  if (!/^\d+$/.test(value.trim())) return Number.NaN;
  return Number.parseInt(value.trim(), 10);
}

/** Mobile-first guided receive workflow: select, quantity, review, done. */
export default function InventoryReceiveWorkspaceRoute() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('select');
  const [selected, setSelected] = useState<MerchantInventoryItem | null>(null);
  const [quantityInput, setQuantityInput] = useState('');
  const [quantityTouched, setQuantityTouched] = useState(false);
  const [notesInput, setNotesInput] = useState('');
  const [failed, setFailed] = useState(false);

  const adjustmentMutation = useMerchantInventoryAdjustmentMutation();
  const selection = useVariantSelection({
    filter: (item) => item.status.isActive,
    onPreselected: (item) => {
      setSelected(item);
      setStep('quantity');
    },
  });

  const quantity = parseWhole(quantityInput);
  const quantityValid = Number.isInteger(quantity) && quantity > 0 && quantity <= 100000;

  const resetForNext = () => {
    setSelected(null);
    setQuantityInput('');
    setQuantityTouched(false);
    setNotesInput('');
    setFailed(false);
    selection.resetPreselection();
    adjustmentMutation.reset();
    setStep('select');
  };

  const commitReceive = () => {
    if (!selected || !quantityValid) return;
    setFailed(false);
    adjustmentMutation.mutate(
      {
        catalogVariantId: selected.catalogVariantId,
        adjustmentType: 'increase',
        quantity,
        reason: notesInput.trim() || 'Stock received at the counter',
        reasonCode: 'restock',
        notes: notesInput.trim() || undefined,
      },
      {
        onSuccess: () => setStep('done'),
        onError: () => {
          setFailed(true);
          setStep('review');
        },
      },
    );
  };

  const onHandAfter = selected && quantityValid ? selected.quantities.onHand + quantity : null;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col px-4 py-4">
      {step === 'select' ? (
        <VariantSelectStep
          selection={selection}
          heading="Receive stock"
          subheading="Choose the product that arrived."
          emptyCopy={{
            noMatch: 'No products match. Check the name or SKU.',
            noStock: 'No tracked stock yet. Start tracking a variant from the inventory page first.',
          }}
          onSelect={(item) => {
            setSelected(item);
            setStep('quantity');
          }}
        />
      ) : null}

      {step === 'quantity' && selected ? (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Receive stock</h1>
          <div className="mt-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">{selected.productName}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {selected.variantName} · {selected.sku}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              Currently{' '}
              <span className="font-medium text-foreground tabular-nums">
                {units(selected.quantities.onHand)}
              </span>{' '}
              on hand
            </p>
          </div>
          <label htmlFor="receive-quantity" className="mt-5 block text-sm font-semibold">
            How many arrived?
          </label>
          <input
            id="receive-quantity"
            inputMode="numeric"
            value={quantityInput}
            onChange={(event) => {
              setQuantityInput(event.target.value);
              setFailed(false);
            }}
            onBlur={() => setQuantityTouched(true)}
            autoComplete="off"
            autoFocus
            className="mt-1.5 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-lg outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <p
            className={`mt-2 text-sm ${!quantityValid && (quantityInput !== '' || quantityTouched) ? 'text-destructive' : 'text-muted-foreground'}`}
            role={!quantityValid && (quantityInput !== '' || quantityTouched) ? 'alert' : undefined}
          >
            {quantityValid
              ? `${units(onHandAfter ?? 0)} will be on hand.`
              : quantityInput !== '' || quantityTouched
                ? 'Enter a whole number greater than zero.'
                : ' '}
          </p>
          <label htmlFor="receive-notes" className="mt-4 block text-sm font-semibold">
            Delivery note <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <input
            id="receive-notes"
            value={notesInput}
            onChange={(event) => setNotesInput(event.target.value)}
            placeholder="Supplier or delivery reference"
            autoComplete="off"
            maxLength={200}
            className="mt-1.5 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <MerchantMobileFooter>
            <ContextActionBar
              action={
                <button
                  type="button"
                  disabled={!quantityValid}
                  onClick={() => setStep('review')}
                  className="min-h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-50"
                >
                  Review
                </button>
              }
              hint="You confirm on the next screen. Nothing is recorded yet."
            />
          </MerchantMobileFooter>
        </>
      ) : null}

      {step === 'review' && selected ? (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Check before recording</h1>
          <div className="mt-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">{selected.productName}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {selected.variantName} · {selected.sku}
            </p>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Quantity received</dt>
                <dd className="font-semibold tabular-nums">{units(quantity)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">On hand after</dt>
                <dd className="font-medium tabular-nums">{units(onHandAfter ?? 0)}</dd>
              </div>
            </dl>
          </div>
          {failed ? (
            <div
              className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4"
              role="alert"
            >
              <p className="text-sm font-semibold">Stock was not updated</p>
              <p className="mt-1 text-sm text-muted-foreground">
                The connection or server failed. Check the current stock count before trying
                again so nothing is counted twice.
              </p>
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">
            Stock increases once when you confirm. If the connection fails, verify the new count
            before retrying.
          </p>
          <MerchantMobileFooter>
            <ContextActionBar
              action={
                <button
                  type="button"
                  disabled={adjustmentMutation.isPending}
                  onClick={commitReceive}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-60"
                >
                  {adjustmentMutation.isPending ? (
                    <>
                      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                      Recording…
                    </>
                  ) : failed ? (
                    'Try again'
                  ) : (
                    'Record receipt'
                  )}
                </button>
              }
              hint={`Receiving ${units(quantity)} × ${selected.productName}`}
            />
          </MerchantMobileFooter>
        </>
      ) : null}

      {step === 'done' && selected ? (
        <>
          <div className="mt-8 text-center">
            <p className="text-lg font-semibold">Stock received</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {`${units(quantity)} × ${selected.productName} added. New count shows on the inventory list.`}
            </p>
          </div>
          <div className="mt-8 space-y-3">
            <button
              type="button"
              onClick={resetForNext}
              className="min-h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
            >
              Receive more stock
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
