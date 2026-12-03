/**
 * Redirects the admin index path to the inventory-backed dashboard route.
 */

import { Navigate } from 'react-router';

/**
 * Redirects `/` to `/dashboard` so the dashboard guard evaluates the canonical deep-link path.
 *
 * @returns A client-side replacement navigation to the dashboard route.
 */
export default function HomeRedirectRoute() {
  return <Navigate to="/dashboard" replace />;
}
