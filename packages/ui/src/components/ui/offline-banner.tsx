/**
 * Shared offline connectivity banner.
 *
 * @remarks
 * - **Scope:** all three applications; mounted once per app shell.
 * - **Authority:** browser connectivity events through `useOnlineStatus`.
 * - **Invariants:** invisible while online; when offline the banner explains
 *   that information may be out of date and changes cannot be saved. It never
 *   blocks interaction — local behavior decides what remains possible.
 */

import { CloudOff } from 'lucide-react';

import { useOnlineStatus } from '../../hooks/use-online-status';
import { cn } from '../../lib/utils';

interface OfflineBannerProps {
  className?: string;
}

/**
 * Renders a connectivity loss notice fixed to the top of the viewport.
 *
 * @param props - Component props.
 * @param props.className - Optional additional banner classes.
 * @returns The offline aside element, or null while online.
 */
export function OfflineBanner({ className }: OfflineBannerProps) {
  const online = useOnlineStatus();
  if (online) return null;

  return (
    <aside
      role="status"
      aria-live="polite"
      className={cn(
        'fixed inset-x-0 top-0 z-50 border-b border-warning bg-warning px-4 py-2 text-center text-xs font-medium text-warning-foreground',
        className,
      )}
    >
      <CloudOff className="mr-1.5 inline-block size-3.5 align-[-2px]" aria-hidden="true" />
      You are offline. Information may be out of date, and changes cannot be saved until the
      connection returns.
    </aside>
  );
}
