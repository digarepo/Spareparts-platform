/**
 * API base URL resolution.
 *
 * @remarks
 * - `VITE_API_BASE_URL` wins when configured.
 * - Browser (production and development): same-origin `/api`. In production
 *   the reverse proxy forwards it to the API service; in development the
 *   Vite proxy does the same (VITE_API_PROXY_TARGET), so LAN devices work
 *   without host baking and the topology matches production (DEP153).
 * - SSR server-side: `API_INTERNAL_URL` runtime env — server-to-server
 *   traffic inside the deployment network never hairpins through the proxy.
 */
export const API_BASE_URL: string = (() => {
  if (import.meta.env?.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL as string;
  }
  if (typeof window !== 'undefined') {
    return '/api';
  }
  if (typeof process !== 'undefined' && process.env?.API_INTERNAL_URL) {
    return process.env.API_INTERNAL_URL;
  }
  return 'http://localhost:3000';
})();
