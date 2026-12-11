export const API_BASE_URL: string = (() => {
  if (import.meta.env?.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL as string;
  }
  if (typeof window !== 'undefined') {
    // Same-origin in every environment: development uses the vite proxy,
    // production the reverse proxy — both forward /api to the API (DEP153).
    return '/api';
  }
  return 'http://localhost:3000';
})();
