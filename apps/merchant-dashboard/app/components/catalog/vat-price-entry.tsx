/**
 * VAT-aware merchant price entry. The segmented control chooses whether the
 * typed amount is the customer-facing price including VAT or the net amount
 * before VAT. This is an input convenience only: the deployment treatment
 * and rate come from the platform pricing policy and are never changed here.
 *
 * Mode switching reinterprets the literal typed amount — the input value
 * never converts — so toggling repeatedly is exact and cannot drift. The
 * deployment representation is resolved once, at the storage boundary.
 */

import { useEffect, useRef, useState } from 'react';

import {
  decomposeEntryPrice,
  resolveStoredPrice,
  type PriceEntryMode,
} from '@spareparts/ui/lib/vat-price';

import { Input } from '@spareparts/ui/components/ui/input';

import { formatMoney } from '../../lib/format';

export interface VatPricePolicy {
  priceTaxTreatment: 'inclusive' | 'exclusive';
  vatRate: string;
}

export interface VatPriceEntryProps {
  policy: VatPricePolicy;
  /** Stored price in the deployment representation when editing, or null. */
  initialStoredPrice?: string | null;
  disabled?: boolean;
  inputId?: string;
  /**
   * Reports the price to store in the deployment representation, rounded at
   * the storage boundary. Null means the input is empty (not priced) or
   * invalid; the parent decides how to treat each case via `isValid`.
   */
  onResolutionChange: (resolution: { storedPrice: string | null; isValid: boolean }) => void;
}

export function VatPriceEntry({
  policy,
  initialStoredPrice = null,
  disabled = false,
  inputId = 'vat-price-input',
  onResolutionChange,
}: VatPriceEntryProps) {
  // The default mode follows the stored representation: under inclusive
  // treatment merchants think in customer prices, under exclusive in net.
  const defaultMode: PriceEntryMode =
    policy.priceTaxTreatment === 'inclusive' ? 'includes-vat' : 'before-vat';
  const [mode, setMode] = useState<PriceEntryMode>(defaultMode);
  const [input, setInput] = useState(initialStoredPrice ?? '');
  const [invalid, setInvalid] = useState(false);

  // The callback is held in a ref so upstream state updates can never
  // retrigger resolution reporting in a loop.
  const callbackRef = useRef(onResolutionChange);
  callbackRef.current = onResolutionChange;

  useEffect(() => {
    if (input.trim() === '') {
      callbackRef.current({ storedPrice: null, isValid: true });
      return;
    }
    const resolved = resolveStoredPrice(input, mode, policy.priceTaxTreatment, policy.vatRate);
    setInvalid(resolved === null);
    callbackRef.current({ storedPrice: resolved, isValid: resolved !== null });
  }, [input, mode, policy.priceTaxTreatment, policy.vatRate]);

  function switchMode(next: PriceEntryMode) {
    // Literal reinterpretation: the typed amount never converts. Switching
    // mode changes what the same number means — "1000" entered including VAT
    // stays "1000" when reinterpreted as the before-VAT amount — so repeated
    // toggles are exact and can never drift.
    setMode(next);
  }

  function handleInput(value: string) {
    setInput(value);
  }

  const decomposition =
    input.trim() === '' ? null : decomposeEntryPrice(input, mode, policy.vatRate);
  // Configured rate rendered as a whole or trimmed percentage, for example 15.
  const vatPercentLabel = (Number(policy.vatRate) * 100)
    .toFixed(2)
    .replace(/\.00$/, '')
    .replace(/(\.\d)0$/, '$1');

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <label className="text-xs font-medium" htmlFor={inputId}>
          Price (ETB)
        </label>
        <div
          role="group"
          aria-label="Price entry mode"
          className="flex rounded-full border border-border bg-background p-0.5"
        >
          {(
            [
              ['includes-vat', 'VAT inclusive'],
              ['before-vat', 'VAT exclusive'],
            ] as const
          ).map(([value, label]) => {
            const selected = mode === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => switchMode(value)}
                className={`min-h-9 rounded-full px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring ${
                  selected
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <Input
        id={inputId}
        type="text"
        inputMode="decimal"
        className="min-h-11 sm:min-h-7"
        disabled={disabled}
        value={input}
        onChange={(event) => handleInput(event.target.value)}
        placeholder="Leave empty to mark as not priced"
        aria-invalid={invalid || undefined}
        aria-describedby={`${inputId}-decomposition`}
      />
      {invalid ? (
        <p className="text-xs text-destructive" role="alert">
          Enter a valid amount with at most two decimal places.
        </p>
      ) : null}
      {decomposition ? (
        <dl
          id={`${inputId}-decomposition`}
          className="grid gap-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs"
        >
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="tabular-nums">{formatMoney(decomposition.beforeVatAmount, 'ETB')}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{`VAT (${vatPercentLabel}%)`}</dt>
            <dd className="tabular-nums">{formatMoney(decomposition.vatAmount, 'ETB')}</dd>
          </div>
          <div className="flex justify-between font-medium text-foreground">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatMoney(decomposition.customerPrice, 'ETB')}</dd>
          </div>
        </dl>
      ) : (
        <p id={`${inputId}-decomposition`} className="text-xs text-muted-foreground">
          {mode === 'includes-vat'
            ? 'Enter the price the customer pays, VAT included.'
            : 'Enter the price before VAT is added.'}
        </p>
      )}
    </div>
  );
}
