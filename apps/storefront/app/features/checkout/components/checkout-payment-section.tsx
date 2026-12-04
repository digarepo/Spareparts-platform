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

const OPTIONS: { value: PaymentMethod; label: string; hint: string }[] = [
  {
    value: 'cash_on_delivery',
    label: 'Cash on delivery',
    hint: 'Pay when your parts arrive.',
  },
  {
    value: 'bank_transfer',
    label: 'Bank transfer',
    hint: 'Start a transfer payment after your order is placed.',
  },
  {
    value: 'mobile_money',
    label: 'Mobile money',
    hint: 'Start a mobile money payment after your order is placed.',
  },
];

export function CheckoutPaymentSection({
  value,
  onChange,
}: {
  value: PaymentMethod;
  onChange: (value: PaymentMethod) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-semibold text-foreground">Payment</legend>
      <div className="flex flex-col gap-2">
        {OPTIONS.map((opt) => (
          <label
            key={opt.value}
            className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm ${
              value === opt.value ? 'border-primary bg-accent/50' : 'border-border bg-card'
            }`}
          >
            <input
              type="radio"
              name="paymentMethod"
              value={opt.value}
              checked={value === opt.value}
              onChange={() => onChange(opt.value)}
              className="peer sr-only"
            />
            <span
              aria-hidden
              className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-input bg-background peer-focus-visible:ring-1 peer-focus-visible:ring-ring peer-checked:border-primary peer-checked:[&>span]:scale-100"
            >
              <span className="size-2 scale-0 rounded-full bg-primary transition-transform" />
            </span>
            <span>
              <span className="block font-medium text-foreground">{opt.label}</span>
              <span className="block text-xs text-muted-foreground">{opt.hint}</span>
            </span>
          </label>
        ))}
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          Card payments aren't available yet. They'll appear here when the shop enables them.
        </p>
      </div>
    </fieldset>
  );
}
