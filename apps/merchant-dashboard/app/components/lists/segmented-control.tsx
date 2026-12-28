/**
 * Shared segmented control for switching between co-equal list or detail
 * presentations (for example Tracked and Untracked inventory).
 *
 * @remarks
 * - **Scope:** merchant-dashboard surfaces that choose between sibling
 *   result sets with independent state.
 * - **Invariants:** exposes `tablist`/`tab` semantics with
 *   `aria-selected`; selection is visual state only — the consumer owns
 *   what each segment renders.
 */

import type { ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

export interface SegmentedControlOption {
  value: string;
  label: ReactNode;
}

export interface SegmentedControlProps {
  /** Accessible group label, for example `Inventory list`. */
  label: string;
  /** Currently selected option value. */
  value: string;
  options: SegmentedControlOption[];
  onValueChange: (value: string) => void;
}

export function SegmentedControl({
  label,
  value,
  options,
  onValueChange,
}: SegmentedControlProps) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="inline-flex max-w-full items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-1"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onValueChange(option.value)}
            className={cn(
              'min-h-9 rounded-md px-3 text-sm outline-none transition-colors',
              'focus-visible:ring-1 focus-visible:ring-ring',
              active
                ? 'bg-card font-medium text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
