# Task: DEP151-002 — Monorepo-compatible UI images

## Purpose

Correct the template-artifact Dockerfiles that cannot build workspace-dependent
apps. Merchant/admin are SPAs (ssr:false) — build static assets, no Node server.
Storefront requires its SSR Node server.

## Acceptance Criteria

- All three images build from repo-root context.
- Merchant/admin produce static assets consumable by a static file server.
- Storefront runs as a non-root SSR node process.
