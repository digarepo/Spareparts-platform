/**
 * Shared keyboard-aware mobile application shell container.
 *
 * @remarks
 * - **Scope:** mobile-first application layouts in all applications.
 * - **Authority:** the live visual viewport through `useVisualViewport`.
 * - **Invariants:** the shell height tracks the visual viewport rather than
 *   the layout viewport, so the software keyboard resizes rather than overlaps
 *   the shell; pinch-zoomed sessions receive no manipulation; editing sessions
 *   are exposed through `data-editing` for the navigation contract.
 */

import type { ReactNode } from 'react';

import { useVisualViewport } from '../../hooks/use-visual-viewport';
import { cn } from '../../lib/utils';

export interface MobileShellProps {
  /** Header region — rendered fixed at the top of the shell. */
  header: ReactNode;
  /** Scrollable content region. */
  children: ReactNode;
  /** Footer region — bottom navigation or contextual action bar, or neither. */
  footer?: ReactNode;
  /** Optional additional shell classes. */
  className?: string;
}

/**
 * Renders the three-region keyboard-aware mobile shell.
 *
 * @param props - Shell composition props.
 * @returns The shell element with viewport-tracked sizing.
 *
 * @remarks
 * Composition contract:
 * - the shell is a fixed-height flex column exactly matching the visual
 *   viewport, centered with a maximum width so large viewports letterbox the
 *   application instead of stretching it;
 * - the content region is the only scrollable area, with overscroll
 *   containment and scroll padding for focused inputs;
 * - the footer region is supplied per screen type: bottom navigation on
 *   top-level destinations, a contextual action bar on task screens, nothing
 *   on transitional screens.
 *
 * Editing sessions (text input focus) are exposed on the shell as
 * `data-editing="true"` within the `group/shell` pattern, which the bottom
 * navigation uses to remove itself while the keyboard is open. The contextual
 * action bar intentionally remains visible.
 */
export function MobileShell({ header, children, footer, className }: MobileShellProps) {
  const viewport = useVisualViewport();
  const height = viewport.height > 0 ? viewport.height : undefined;

  return (
    <div
      data-editing={viewport.editing && !viewport.zoomed ? 'true' : undefined}
      className={cn(
        'group/shell mx-auto flex w-full max-w-xl flex-col bg-background',
        'fixed inset-x-0',
        className,
      )}
      style={{
        top: viewport.offsetTop > 0 ? viewport.offsetTop : 0,
        height: height ?? ('100dvh' as unknown as number),
      }}
    >
      <div className="flex-none">{header}</div>
      <main
        id="mobile-shell-main"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pt-4"
      >
        {children}
      </main>
      {footer ? <div className="flex-none">{footer}</div> : null}
    </div>
  );
}
