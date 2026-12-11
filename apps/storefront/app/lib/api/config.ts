/**
 * API base URL resolution.
 *
 * @remarks
 * - `VITE_API_BASE_URL` wins when configured.
 * - Browser production: same-origin `/api` — the reverse proxy forwards it
 *   to the API service, so no cross-origin traffic or build-time host
 *   baking is required (DEP153).
 * - Browser dev: derives the host from the page hostname so the app works
 *   when opened from another device on the LAN.
 * - SSR server-side: `API_INTERNAL_URL` runtime env — server-to-server
 *   traffic inside the deployment network never hairpins through the proxy.
 */
export const API_BASE_URL: string = (() => {
  if (import.meta.env?.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL as string;
  }
  if (typeof window !== 'undefined') {
    if (import.meta.env?.DEV) {
      return `${window.location.protocol}//${window.location.hostname}:3000`;
    }
    return '/api';
  }
  if (typeof process !== 'undefined' && process.env?.API_INTERNAL_URL) {
    return process.env.API_INTERNAL_URL;
  }
  return 'http://localhost:3000';
})();
