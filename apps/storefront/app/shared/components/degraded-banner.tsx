import type { ReactNode } from 'react';

/**
 * Non-blocking degraded capability banner (STOREUI12-009).
 *
 * @remarks
 * Used when a non-authoritative subsystem (e.g. search) is down but the
 * purchase path still works. Never implies data that isn't there.
 */
export function DegradedBanner({
  children,
  message,
}: {
  children?: ReactNode;
  message: string;
}) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs text-foreground"
    >
      <span aria-hidden>⚠</span>
      <span>{message}</span>
      {children}
    </div>
  );
}
