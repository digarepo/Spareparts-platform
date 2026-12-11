# Task: DEP153-002 — Reverse proxy and static SPA serving

## Purpose

Caddy reverse proxy: TLS, compression, API routing, SSR storefront, static
merchant/admin SPAs with correct SPA fallback routing.

## Acceptance Criteria

- SPA deep links resolve correctly.
- API paths route to the API with correct CORS behavior.
- Infrastructure ports not exposed publicly.
