/**
 * Shared contextual action bar for mobile task screens.
 *
 * @remarks
 * - **Scope:** editing, review and transaction workflows in all applications.
 * - **Authority:** the consuming screen decides the action, its state and the
 *   supporting summary; this component is presentational.
 * - **Invariants:** the bar remains visible above the software keyboard so the
 *   primary action stays reachable while editing; it never coexists with the
 *   bottom navigation on the same screen; destructive actions never appear here.
 */

import type { ReactNode } from 'react';

import { cn } from '../../lib/utils';

export interface ContextActionBarProps {
  /** Primary action element — typically one prominent button. */
  action: ReactNode;
  /** Optional leading summary (for example a live total) shown beside the action. */
  summary?: ReactNode;
  /** Optional consequence line rendered above the action inside the bar. */
  hint?: ReactNode;
  /** Optional additional classes. */
  className?: string;
}

/**
 * Renders the sticky contextual action footer for task screens.
 *
 * @param props - Component props.
 * @returns The action bar element.
 *
 * @remarks
 * The bar respects safe-area insets and stays within the keyboard-aware shell
 * flow: because the shell tracks the visual viewport, the bar naturally rests
 * above the open keyboard. Exactly one primary action belongs here; secondary
 * destructive or cancel paths belong in the content area or header, never
 * adjacent to the commit action.
 */
export function ContextActionBar({ action, summary, hint, className }: ContextActionBarProps) {
  return (
    <div
      className={cn(
        'flex flex-col border-t border-border bg-card',
        'pb-[calc(0.5rem+env(safe-area-inset-bottom))]',
        className,
      )}
    >
      {hint ? <div className="px-4 pt-2 text-xs text-muted-foreground">{hint}</div> : null}
      <div className="flex items-center gap-3 px-4 pt-2">
        {summary ? <div className="max-w-[45%] shrink-0 font-semibold">{summary}</div> : null}
        <div className="flex-1 [&>button]:min-h-12 [&>button]:w-full">{action}</div>
      </div>
    </div>
  );
}
