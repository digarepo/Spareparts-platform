/**
 * Guided physical count workspace.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/inventory/count`, the mobile-first task
 *   surface reached from inventory rows and the dashboard quick action.
 * - **Authority:** count evidence goes through the governed stock-count
 *   boundary with persistent operation identity; a count never changes stock.
 * - **Invariants:** the difference between system and physical quantity is
 *   visible before recording; retrying the same count can never record twice;
 *   the done state explains honestly what happens next.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Loader2 } from 'lucide-react';

import { ContextActionBar } from '@spareparts/ui/components/ui/context-action-bar';

import type { MerchantInventoryItem } from '../lib/inventory';
import { useMerchantInventoryStockCountMutation } from '../lib/inventory/physical-inventory';
import type { RecordInventoryStockCountResponse } from '@spareparts/contracts/inventory';
import { usePersistentOperationId } from '../lib/inventory/operation-identity';
import { MerchantMobileFooter } from '../components/layout/mobile-shell-footer';
import {
  useVariantSelection,
  VariantSelectStep,
} from '../components/inventory/variant-selection';

type Step = 'select' | 'count' | 'review' | 'done';

function units(value: number): string {
  return value.toLocaleString();
}

function parseWhole(value: string): number {
  if (!/^\d+$/.test(value.trim())) return Number.NaN;
  return Number.parseInt(value.trim(), 10);
}

/** Mobile-first guided count workflow: select, count, review, done. */
export default function InventoryCountWorkspaceRoute() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('select');
  const [selected, setSelected] = useState<MerchantInventoryItem | null>(null);
  const [countedInput, setCountedInput] = useState('');
  const [countTouched, setCountTouched] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<RecordInventoryStockCountResponse | null>(null);

  const countMutation = useMerchantInventoryStockCountMutation();
  const { clearOperationId, operationId, startNewOperationId } = usePersistentOperationId(
    'count',
    selected?.catalogVariantId ?? 'unselected',
  );
  const selection = useVariantSelection({
    filter: (item) => item.status.isActive,
    onPreselected: (item) => {
      setSelected(item);
      setStep('count');
    },
  });

  const counted = parseWhole(countedInput);
  const countValid = Number.isInteger(counted) && counted >= 0 && counted <= 1000000;
  const difference = selected && countValid ? counted - selected.quantities.onHand : null;

  const resetForNext = () => {
    setSelected(null);
    setCountedInput('');
    setCountTouched(false);
    setFailed(false);
    setResult(null);
    selection.resetPreselection();
    startNewOperationId();
    countMutation.reset();
    setStep('select');
  };

  const commitCount = () => {
    if (!selected || !countValid) return;
    setFailed(false);
    countMutation.mutate(
      {
        catalogVariantId: selected.catalogVariantId,
        operationId,
        countedQuantity: counted,
      },
      {
        onSuccess: (outcome) => {
          clearOperationId();
          setResult(outcome);
          setStep('done');
        },
        onError: () => {
          setFailed(true);
          setStep('review');
        },
      },
    );
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col px-4 py-4">
      {step === 'select' ? (
        <VariantSelectStep
          selection={selection}
          heading="Count stock"
          subheading="Choose the product you are counting."
          emptyCopy={{
            noMatch: 'No products match. Check the name or SKU.',
            noStock: 'No tracked stock yet. Start tracking a variant from the inventory page first.',
          }}
          onSelect={(item) => {
            setSelected(item);
            setStep('count');
          }}
        />
      ) : null}

      {step === 'count' && selected ? (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Count stock</h1>
          <div className="mt-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">{selected.productName}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {selected.variantName} · {selected.sku}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              System expects{' '}
              <span className="font-medium text-foreground tabular-nums">
                {units(selected.quantities.onHand)}
              </span>{' '}
              on hand
            </p>
          </div>
          <label htmlFor="count-quantity" className="mt-5 block text-sm font-semibold">
            How many are physically present?
          </label>
          <input
            id="count-quantity"
            inputMode="numeric"
            value={countedInput}
            onChange={(event) => {
              setCountedInput(event.target.value);
              setFailed(false);
            }}
            onBlur={() => setCountTouched(true)}
            autoComplete="off"
            autoFocus
            className="mt-1.5 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-lg outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <p
            className={`mt-2 text-sm ${!countValid && (countedInput !== '' || countTouched) ? 'text-destructive' : 'text-muted-foreground'}`}
            role={!countValid && (countedInput !== '' || countTouched) ? 'alert' : undefined}
          >
            {countValid
              ? difference === 0
                ? 'Matches the system count.'
                : `${difference !== null && difference > 0 ? '+' : ''}${units(difference ?? 0)} difference from the system count.`
              : countedInput !== '' || countTouched
                ? 'Enter a whole number, zero or more.'
                : ' '}
          </p>
          <MerchantMobileFooter>
            <ContextActionBar
              action={
                <button
                  type="button"
                  disabled={!countValid}
                  onClick={() => setStep('review')}
                  className="min-h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-50"
                >
                  Review
                </button>
              }
              hint="You confirm on the next screen. Counting never changes stock."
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
                <dt className="text-muted-foreground">Physically present</dt>
                <dd className="font-semibold tabular-nums">{units(counted)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">System count</dt>
                <dd className="font-medium tabular-nums">{units(selected.quantities.onHand)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Difference</dt>
                <dd className="font-medium tabular-nums">
                  {difference !== null && difference > 0 ? '+' : ''}
                  {units(difference ?? 0)}
                </dd>
              </div>
            </dl>
          </div>
          {failed ? (
            <div
              className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4"
              role="alert"
            >
              <p className="text-sm font-semibold">Count was not recorded</p>
              <p className="mt-1 text-sm text-muted-foreground">
                The connection or server failed. Try again from this screen; the same count can
                never be recorded twice.
              </p>
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">
            Recording a count does not change stock. If there is a difference, investigate and
            correct it with a stock adjustment when you know why.
          </p>
          <MerchantMobileFooter>
            <ContextActionBar
              action={
                <button
                  type="button"
                  disabled={countMutation.isPending}
                  onClick={commitCount}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-60"
                >
                  {countMutation.isPending ? (
                    <>
                      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                      Recording…
                    </>
                  ) : failed ? (
                    'Try again'
                  ) : (
                    'Record count'
                  )}
                </button>
              }
              hint={`Counting ${selected.productName}`}
            />
          </MerchantMobileFooter>
        </>
      ) : null}

      {step === 'done' && selected && result ? (
        <>
          <div className="mt-8 text-center">
            <p className="text-lg font-semibold">
              {result.duplicate ? 'Count already recorded' : 'Count recorded'}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {result.count.discrepancy === 0
                ? `${selected.productName} matches the system count. Stock is unchanged.`
                : `Difference of ${units(result.count.discrepancy)} recorded for ${selected.productName}. Stock is unchanged until you correct it with an adjustment.`}
            </p>
          </div>
          <div className="mt-8 space-y-3">
            <button
              type="button"
              onClick={resetForNext}
              className="min-h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
            >
              Count another product
            </button>
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="min-h-12 w-full rounded-xl border border-border bg-card text-base font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
            >
              Back to inventory
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
