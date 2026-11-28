import { isRouteErrorResponse } from 'react-router';

import { AppErrorState } from './app-error-state';
import { NotFoundState } from './not-found-state';

/**
 * Route-level error boundary renderer (STOREUI12-023).
 *
 * @remarks
 * - **Scope:** storefront route modules.
 * - **Authority:** renders the shared error vocabulary; route files wire it
 *   via `export function ErrorBoundary`.
 * - **Invariants:** 404 responses render `NotFoundState`; everything else
 *   renders `AppErrorState` with the correlation-safe message — never a
 *   blank screen, never raw stack output outside dev.
 */
export function RouteErrorBoundary({ error }: { error: unknown }) {
  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      return <NotFoundState title="Page not found" />;
    }
    return (
      <AppErrorState
        title={`Something went wrong (${error.status})`}
        error={new Error(error.statusText || 'Request failed')}
      />
    );
  }
  if (error instanceof Error) {
    return <AppErrorState error={error} />;
  }
  return <AppErrorState error={new Error('An unexpected error occurred.')} />;
}
