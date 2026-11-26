/**
 * API base URL resolution.
 *
 * @remarks
 * - `VITE_API_BASE_URL` wins when configured.
 * - Dev fallback derives the host from the page hostname so the app works
 *   when opened from another device on the LAN.
 */
export const API_BASE_URL: string = (() => {
  if (import.meta.env?.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL as string;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.protocol}//${window.location.hostname}:3000`;
  }
  return 'http://localhost:3000';
})();
