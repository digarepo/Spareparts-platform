import { Check } from 'lucide-react';

/** Visual checkout progress indicator; it never implies order creation. */
export const CHECKOUT_STEPS = [
  { id: 'contact', label: 'Contact' },
  { id: 'shipping', label: 'Shipping' },
  { id: 'review', label: 'Review & pay' },
] as const;

export type CheckoutStep = (typeof CHECKOUT_STEPS)[number]['id'];

export function CheckoutStepper({ current }: { current: CheckoutStep }) {
  const currentIndex = CHECKOUT_STEPS.findIndex((step) => step.id === current);
  return (
    <ol aria-label="Checkout progress" className="grid grid-cols-3 gap-2 sm:gap-3">
      {CHECKOUT_STEPS.map((step, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo';
        return (
          <li key={step.id} className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-current={state === 'current' ? 'step' : undefined}
                className={`flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium ${
                  state === 'done'
                    ? 'border-success bg-success text-success-foreground'
                    : state === 'current'
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-muted text-muted-foreground'
                }`}
              >
                {state === 'done' ? <Check className="size-3.5" aria-hidden /> : index + 1}
              </span>
              <span
                className={`truncate text-xs sm:text-sm ${
                  state === 'current'
                    ? 'font-medium text-foreground'
                    : state === 'done'
                      ? 'text-foreground'
                      : 'text-muted-foreground'
                }`}
              >
                {step.label}
              </span>
            </div>
            <div
              aria-hidden
              className={`mt-2 h-0.5 rounded-full ${
                index < currentIndex
                  ? 'bg-success'
                  : index === currentIndex
                    ? 'bg-primary'
                    : 'bg-border'
              }`}
            />
          </li>
        );
      })}
    </ol>
  );
}
