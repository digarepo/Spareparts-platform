/**
 * Provides safe route-error boundaries for shell-hosted and root-level admin failures.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** normalized safe error classification from `describeAdminError`.
 * - **Invariants:** backend messages, stack traces, and partial privileged content are never rendered.
 */

import { AppErrorState } from './app-error-state';

/**
 * Renders a route error inside the existing admin shell without adding another main landmark.
 *
 * @param props - Component props.
 * @param props.error - The unhandled route error intercepted by React Router.
 * @returns A safe shell-hosted error state with a retry action.
 */
export function MerchantShellRouteErrorBoundary({ error }: { error: unknown }) {
  return <AppErrorState error={error} onRetry={() => window.location.reload()} />;
}

/**
 * Renders a root-level route error when the admin shell itself cannot be composed.
 *
 * @param props - Component props.
 * @param props.error - The unhandled root error intercepted by React Router.
 * @returns A safe full-page error state with exactly one main landmark.
 */
export function MerchantRouteErrorBoundary({ error }: { error: unknown }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <MerchantShellRouteErrorBoundary error={error} />
    </main>
  );
}
