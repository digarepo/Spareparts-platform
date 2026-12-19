import { Field, FieldLabel, FieldLegend, FieldSet } from '@spareparts/ui/components/ui/field';
import { Banknote, Landmark, Smartphone } from 'lucide-react';

/**
 * Payment method selection (STOREUI12-034/008).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** payment is initiated only after the order obligation
 *   exists; unsupported methods render as explicitly unavailable, never as
 *   a fake payment UI.
 */
export type PaymentMethod = 'cash_on_delivery' | 'bank_transfer' | 'mobile_money';

const OPTIONS: { value: PaymentMethod; label: string; hint: string; icon: typeof Banknote }[] = [
  {
    value: 'cash_on_delivery',
    label: 'Cash on delivery',
    hint: 'Pay when your parts arrive.',
    icon: Banknote,
  },
  {
    value: 'bank_transfer',
    label: 'Bank transfer',
    hint: 'Start a transfer payment after your order is placed.',
    icon: Landmark,
  },
  {
    value: 'mobile_money',
    label: 'Mobile money',
    hint: 'Start a mobile money payment after your order is placed.',
    icon: Smartphone,
  },
];

export function CheckoutPaymentSection({
  value,
  onChange,
  availableMethods,
}: {
  value: PaymentMethod;
  onChange: (value: PaymentMethod) => void;
  /** Online methods enabled by the configured provider; cash on delivery is always available. */
  availableMethods: readonly string[];
}) {
  const isAvailable = (method: PaymentMethod) =>
    method === 'cash_on_delivery' || availableMethods.includes(method);
  return (
    <FieldSet className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <FieldLegend className="text-sm font-semibold text-foreground">Payment</FieldLegend>
      <div className="flex flex-col gap-2">
        {OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const available = isAvailable(opt.value);
          return (
            <FieldLabel
              key={opt.value}
              className={`flex items-start gap-3 rounded-md border p-3 text-sm ${
                value === opt.value ? 'border-primary bg-accent/50' : 'border-border bg-card'
              } ${available ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
            >
              <input
                type="radio"
                name="paymentMethod"
                value={opt.value}
                checked={value === opt.value}
                disabled={!available}
                onChange={() => onChange(opt.value)}
                className="peer sr-only"
              />
              <span
                aria-hidden
                className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-input bg-background peer-focus-visible:ring-1 peer-focus-visible:ring-ring peer-checked:border-primary peer-checked:[&>span]:scale-100"
              >
                <span className="size-2 scale-0 rounded-full bg-primary transition-transform" />
              </span>
              <span className="flex min-w-0 flex-1 items-start gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Icon className="size-4" aria-hidden />
                </span>
                <span>
                  <span className="block font-medium text-foreground">{opt.label}</span>
                  <span className="block text-xs leading-5 text-muted-foreground">
                    {available ? opt.hint : 'Not available on this shop right now.'}
                  </span>
                </span>
              </span>
            </FieldLabel>
          );
        })}
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          Card payments aren't available yet. They'll appear here when the shop enables them.
        </p>
      </div>
    </FieldSet>
  );
}
