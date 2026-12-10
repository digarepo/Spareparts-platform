# Phase 15 — Observability, Operations & Environment Isolation: completion

Branch: `feat/phase-15-observability-ops`

## Task closure evidence

### OBS15-001 — Correlation IDs + trace context

- `RequestContextMiddleware` generates a UUID when the client sends none and
  propagates any client-supplied `x-correlation-id`; the id is echoed on every
  response header.
- All three browser applications attach `x-correlation-id` to every API call
  through their shared clients (storefront, merchant dashboard, platform admin).
- Gap closed this phase: error envelopes now carry `correlationId` in the body
  (`ApiErrorSchema` extended), sourced from the middleware-generated context so
  even clients that sent no header receive a support-friendly reference.
  Verified: `api-exception.filter.spec.ts` 3/3.

### OBS15-002 / OBS15-020 — Structured logging, redaction, tenant-safe masking

- `formatStructuredLog` in `@spareparts/observability` redacts keys matching
  credential and contact patterns (`password`, `secret`, `token`,
  `authorization`, `cookie`, `otp`, `totp`, `api[-_]?key`, `phone`, `email`,
  `recipient`, `credential`, `recovery`) at any nesting depth.
- Verified empirically: nested sensitive keys render `[redacted]`, benign keys
  pass through, circular/hostile metadata never throws.
- Regression spec: `packages/observability/src/index.spec.ts` 5/5.

### OBS15-003 / OBS15-021 — Metrics non-interference + tenant-safe aggregation

- `MetricsHooks` promoted to a global singleton module (`ObservabilityModule`)
  so operational instrumentation aggregates into one descriptive registry.
- Key operations instrumented with `safeObserve` and tenant-safe labels only:
  - order creation (`order_creation_total`, checkout success/failure)
  - payment initiation (`payment_initiation_total` + duration)
  - inventory reservation (`inventory_reservation_total` + duration, conflict
    vs failure distinguished)
  - search queries (`search_queries_total` + duration, unavailable vs error)
- Tenant-safety is structural: the `MetricLabels` type admits only
  `route_class`, `scope`, `status_class`, `dependency`, `result` — there is no
  field that could carry a tenant or actor identifier. Greppable verification:
  zero tenant references in any metric call site.
- Verified: typecheck + build green, affected suites 18/18 then final run.

### OBS15-040 — Alert policy + SLO signals

- `docs/ops/alert-policy.md` defines three bounded alert classes
  (correctness-risk, isolation-risk, availability/performance) with human-only
  response procedures. Hard rules: no automated remediation, no governance
  bypass, alerts are descriptive never authoritative, bounded tenant-safe
  label cardinality.

### OBS15-060 / OBS15-061 — Operational access policy, no impersonation

- `docs/ops/operational-access-policy.md` documents access classes, audit
  requirements, the no-impersonation hard boundary, and the break-glass
  procedure.
- Verified by construction: no impersonation/act-as/sudo/on-behalf-of
  machinery exists anywhere in the codebase (greppable invariant). Support
  workflows use bounded permission-gated staff-assist actions only.

### OBS15-080 — Secrets ownership, rotation, revocation

- Pre-existing `docs/ops/secrets-inventory.md` and `docs/ops/secrets-rotation.md`
  satisfy the acceptance criteria: per-secret owner, purpose, scope, rotation
  procedure, revocation procedure, compromise-degrades-access-not-correctness.
- No changes required this phase; verified the documents cover every secret in
  `.env.example` plus provider credentials.

### OBS15-090 — Environment isolation + parity

- `npm run check:env-parity` passes: no direct `process.env` access in domain,
  contract, or observability packages; no environment-based semantic branching.
- The single environment-conditional (`chapa-payment.provider.ts` live/test
  default) is a capability/availability control documented in
  `docs/ops/environment-parity.md`, not semantic drift — payment semantics are
  identical across environments.
- `.env.example` contains localhost placeholders only; no cross-environment
  secret sharing.

### OBS15-200 — Observability non-interference smoke

- `apps/api/src/infrastructure/observability-noninterference.spec.ts` — 6/6:
  - `safeObserve` contains telemetry exceptions
  - structured logging never throws for hostile/circular metadata
  - disabled metrics accept identical calls without caller branching
  - search succeeds with a sabotaged (always-throwing) metrics exporter
  - search business failures still propagate under sabotaged telemetry
  - inventory reservation invariants (insufficient-stock rejection) hold
    identically under sabotaged telemetry

## Definition-of-done notes

- Correlation IDs: end-to-end on critical paths (client → API → error body).
- Structured logs/metrics exist with tenant-safe redaction.
- Alerting documented as human-only signals.
- Secrets lifecycle documented with ownership, rotation, revocation.
- Environment isolation enforced and continuously checked in CI.
