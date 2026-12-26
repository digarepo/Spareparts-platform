/**
 * Shared mobile bottom navigation bar.
 *
 * @remarks
 * - **Scope:** all applications with mobile-first navigation.
 * - **Authority:** the consuming application decides destinations, active
 *   state and routing; this component is presentational.
 * - **Invariants:** labels are always visible (never icon-only); touch
 *   targets meet the 44px minimum; safe-area insets are respected; the bar
 *   hides itself when the keyboard-aware shell marks an editing session.
 */

import type { ReactNode } from 'react';

import { cn } from '../../lib/utils';

/**
 * Renders the bottom navigation container fixed within the mobile shell.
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
        'flex items-stretch border-t border-border bg-card px-1',
        'pb-[calc(0.25rem+env(safe-area-inset-bottom))] pt-1',
        'group-data-[editing=true]/shell:hidden',
        className,
      )}
    >
      {children}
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
  /** Visually elevated emphasis for the primary workspace destination. */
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
 * Emphasis is a visual treatment only (elevated amber affordance for the
 * merchant sales workspace); it never implies a different navigation or
 * execution model — every destination navigates, none executes.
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
        'rounded-lg px-1 py-1 text-[0.6875rem] font-medium outline-none',
        'focus-visible:ring-1 focus-visible:ring-ring',
        'active:opacity-70',
        active ? 'font-bold text-foreground' : 'text-muted-foreground',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex items-center justify-center',
          emphasized &&
            '-mt-4 rounded-xl bg-brand-gold p-1.5 text-brand-gold-foreground shadow-sm [&>svg]:size-7',
        )}
      >
        {icon}
      </span>
      <span className="max-w-full truncate">{label}</span>
      {indicator ? (
        <span
          aria-hidden="true"
          className="absolute right-2 top-1 size-1.5 rounded-full bg-destructive"
        />
      ) : null}
    </button>
  );
}
