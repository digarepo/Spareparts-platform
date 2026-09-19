/**
 * Checkout step indicator (STOREUI12-034).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** visual only — order creation still requires the
 *   explicit Place order action at the review step.
 */
export const CHECKOUT_STEPS = [
  { id: 'contact', label: 'Contact' },
  { id: 'shipping', label: 'Shipping' },
  { id: 'review', label: 'Review & pay' },
] as const;

export type CheckoutStep = (typeof CHECKOUT_STEPS)[number]['id'];

export function CheckoutStepper({ current }: { current: CheckoutStep }) {
  const currentIndex = CHECKOUT_STEPS.findIndex((s) => s.id === current);
  return (
    <ol aria-label="Checkout progress" className="flex items-center gap-2">
      {CHECKOUT_STEPS.map((step, i) => {
        const state =
          i < currentIndex ? 'done' : i === currentIndex ? 'current' : 'todo';
        return (
          <li key={step.id} className="flex items-center gap-2">
            <span
              aria-current={state === 'current' ? 'step' : undefined}
              className={`flex size-6 items-center justify-center rounded-full text-xs font-medium ${
                state === 'done'
                  ? 'bg-success text-success-foreground'
                  : state === 'current'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
              }`}
            >
              {i + 1}
            </span>
            <span
              className={`text-xs sm:text-sm ${
                state === 'current'
                  ? 'font-medium text-foreground'
                  : 'text-muted-foreground'
              }`}
            >
              {step.label}
            </span>
            {i < CHECKOUT_STEPS.length - 1 && (
              <span
                className="mx-1 h-px w-4 shrink bg-border sm:w-6"
                aria-hidden
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
