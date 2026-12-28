/**
 * Shared mobile bottom navigation bar.
 *
 * @remarks
 * - **Scope:** all applications with mobile-first navigation.
 * - **Authority:** the consuming application decides destinations, active
 *   state and routing; this component is presentational.
 * - **Invariants:** labels are always visible (never icon-only); touch
 *   targets meet the 44px minimum; safe-area insets are respected; the bar
 *   hides itself when the keyboard-aware shell marks an editing session;
 *   the bar is a floating rounded surface — no edge-to-edge strip, no
 *   negative offsets, no overlapping the home indicator.
 */

import type { ReactNode } from 'react';

import { cn } from '../../lib/utils';

/**
 * Renders the floating bottom navigation container within the mobile shell.
 *
 * @param props - Component props.
 * @param props.children - Destination items, typically `BottomNavigationItem` elements.
 * @param props.className - Optional additional classes.
 * @returns The navigation landmark element.
 *
 * @remarks
 * The bar participates in the keyboard-aware shell contract: when the shell
 * applies the editing state, the bar is hidden so the keyboard and contextual
 * actions own the vertical space. Applications render it only on top-level
 * destinations; task screens use the contextual action bar instead.
 *
 * The surface floats above the safe area with side margins and a measured
 * bottom gap, so the shell's reserved footer space keeps the last content
 * action fully clear of the navigation at every scroll position.
 */
export function BottomNavigation({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <nav
      aria-label="Primary"
      className={cn(
        'px-3 pt-1.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]',
        'group-data-[editing=true]/shell:hidden',
        className,
      )}
    >
      <div className="flex items-stretch gap-0.5 rounded-full border border-border bg-card p-1.5 shadow-md shadow-foreground/5">
        {children}
      </div>
    </nav>
  );
}

export interface BottomNavigationItemProps {
  /** Visible destination label — always rendered, never icon-only. */
  label: string;
  /** Leading icon element. */
  icon: ReactNode;
  /** Whether this destination is currently active. */
  active?: boolean;
  /** Gold treatment for the primary workspace destination. */
  emphasized?: boolean;
  /** Optional alert dot indicator. */
  indicator?: boolean;
  /** Click handler — applications compose their router navigation here. */
  onClick?: () => void;
  /** Accessible label override when the visible label is insufficient. */
  'aria-label'?: string;
}

/**
 * Renders one bottom navigation destination.
 *
 * @param props - Destination props.
 * @returns The destination button.
 *
 * @remarks
 * The active destination reads through a quiet accent well, a stronger icon
 * stroke and a semibold foreground label, exposed as `aria-current="page"`;
 * exactly one destination may be active at a time. The emphasized workspace
 * destination keeps a gold icon well in both states so it stays identifiable
 * without a filled capsule that competes with the current destination.
 * Emphasis is a visual treatment only; every destination navigates, none
 * executes.
 */
export function BottomNavigationItem({
  label,
  icon,
  active = false,
  emphasized = false,
  indicator = false,
  onClick,
  'aria-label': ariaLabel,
}: BottomNavigationItemProps) {
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5',
        'rounded-full px-1 py-1.5 text-[0.6875rem] font-medium outline-none transition-colors',
        'focus-visible:ring-1 focus-visible:ring-ring',
        // Active reads through icon weight, semibold foreground and a quiet
        // accent well — a filled brand capsule read as a competing button.
        active ? 'bg-accent font-semibold text-foreground' : 'text-muted-foreground active:bg-accent',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex items-center justify-center',
          // The emphasized workspace destination keeps its gold icon well in
          // both states so it stays identifiable without a filled capsule.
          emphasized && 'rounded-full bg-brand-gold p-1 text-brand-gold-foreground',
          active && '[&>svg]:stroke-[2.5]',
        )}
      >
        {icon}
      </span>
      <span className="max-w-full truncate">{label}</span>
      {indicator ? (
        <span
          aria-hidden="true"
          className="absolute top-1 right-2 size-1.5 rounded-full bg-destructive"
        />
      ) : null}
    </button>
  );
}
