# Phase 08 — Infrastructure & Runtime Completion

Status: implementation completed on `feat/phase-08-runtime-completion`; verification passed and integration is ready.

Phase 8 completes the runtime substrate required by the platform without making infrastructure a
source of domain truth. PostgreSQL remains authoritative for domain, financial, inventory, order,
payment, fulfillment, and audit state. Redis remains ephemeral coordination/derived-data storage.
Observability remains descriptive and non-authoritative.

## Completed scope

### Runtime configuration and readiness

- API startup validates runtime configuration before Nest bootstrap through
  `assertRuntimeConfig`.
- Worker startup independently validates its runtime shape before executing jobs.
- Production requires strong JWT configuration and explicit Redis location configuration.
- Malformed ports, database URLs, feature-gate values, and rate-limit overrides fail fast without
  echoing secret values.
- `/health` remains process liveness; `/health/ready` checks critical PostgreSQL and Redis
  dependency reachability without exposing tenant data.
- JWT capability configuration is now read at API infrastructure boundaries and passed into the IAM
  domain service explicitly. Domain and contract packages do not read environment variables.

### Request and background execution context

- HTTP requests continue to receive canonical request context and correlation IDs through
  AsyncLocalStorage.
- Correlation IDs are propagated in responses as `x-correlation-id`.
- `AuthContextInterceptor` now binds the lazy Nest Observable pipeline inside an explicit
  AsyncLocalStorage `run` scope. This prevents async protective interceptors from accidentally
  detaching Prisma/RLS authentication context.
- `apps/worker` is a real workspace package with:
  - explicit tenant job context validation before handler/data access;
  - immutable tenant execution context;
  - a named job registry;
  - a tenant job runner;
  - explicit per-job retry policy;
  - retry only for job-declared `JobRetryableError` failures;
  - structured auditable job execution lines;
  - a smoke job and a disabled-by-default startup path.
- Worker gates are startup availability gates only and never select alternate domain semantics.

### Redis coordination primitives

- Redis URL/host/password configuration is parsed at the infrastructure boundary with bounded
  timeout and retry behavior.
- Shared key builders cover environment-aware tenant/platform scoping for locks, idempotency,
  rate limits, reservations, and cache entries.
- Client-controlled key segments are readable only when bounded/safe; otherwise they are hashed.
- `DistributedLockService` provides owner-token TTL coordination, refresh/extension, safe release,
  and bounded acquisition.
- `RateLimitService` provides explicit fixed-window decisions with TTL-backed counters.
- `EphemeralReservationService` provides acquire/extend/release for short-lived coordination only.
- `CacheAsideService` provides typed read-through behavior with TTL, safe fallback to authoritative
  loaders, corruption discard, and non-blocking invalidation.

### Payment webhook coordination and idempotency

- Payment webhook processing remains serialized per provider event through a short distributed lock.
- PostgreSQL provider-event inbox remains the authoritative dedupe mechanism.
- Redis webhook idempotency stores only a pointer to the authoritative inbox record.
- A Redis replay pointer is honored only after PostgreSQL confirms that the same provider/event ID
  completed processing. A missing, poisoned, stale, or mismatched Redis pointer cannot skip the
  authoritative processing path.
- Redis failure does not corrupt webhook state; Postgres constraints remain the fallback authority.
- Checkout idempotency continues to reference authoritative order IDs and replay re-reads order
  truth rather than cached order payloads.

### Rate limiting and abuse-surface controls

- Global API rate limiting is implemented as a protective control after route guards have had an
  opportunity to establish verified identity.
- Surfaces are classified as health, authentication, webhook, public read, customer, tenant,
  platform, or internal.
- Operational defaults are documented in `docs/architecture/api-surface-classification.md` and can
  be tuned with `RATE_LIMIT_<CLASS>_PER_MINUTE` without changing domain semantics.
- Keys are scoped by environment, route class, actor scope, tenant where applicable, and a hashed
  actor fingerprint rather than raw account/IP values.
- Exhaustion returns explicit HTTP 429 plus `retry-after` before domain handler execution.
- Rate-limit responses include bounded `x-ratelimit-limit`, `x-ratelimit-remaining`, and
  `x-ratelimit-reset` headers.
- Redis/limiter failure returns HTTP 503. Protective controls fail closed and are not silently
  bypassed.
- Health routes remain exempt so orchestration can distinguish process/dependency state during an
  incident.

### Observability

- `packages/observability` is now a shared workspace package.
- Shared helpers provide:
  - null-safe mandatory structured fields (`request_id`, `tenant_id`, `scope`, `actor_id`);
  - non-throwing JSON log formatting;
  - `safeObserve` failure containment;
  - low-cardinality baseline counters and latency observations;
  - no-op-capable metrics behavior.
- API startup installs a process-wide Nest logger facade emitting structured JSON lines with
  mandatory safe context. Logging failure cannot alter request behavior.
- API request metrics are grouped by route class, actor scope, and status class; tenant IDs and raw
  IPs are intentionally not metric labels.
- Worker startup and job execution use the same shared structured logging primitives.
- Audit versus telemetry boundaries are documented in
  `docs/ops/audit-vs-observability-checklist.md` and referenced from the pull-request template.

### Security operations

- API surface classification: `docs/architecture/api-surface-classification.md`.
- Secrets inventory: `docs/ops/secrets-inventory.md`.
- Rotation and emergency revocation plan: `docs/ops/secrets-rotation.md`.
- Secrets are technical capabilities only; they do not create domain authority.
- `.env.example` documents safe placeholder configuration, rate-limit ceilings, and the worker
  availability gate without real credentials.

### Quality, deployment, and recovery

- Redis is part of the standard `docker-compose.yml` local dependency set.
- `.github/workflows/ci.yml` defines the quality-gates job for environment parity, uncached
  typecheck, build, ESLint errors, lint-tool regression tests, and formatting.
- `npm run check:env-parity` blocks direct environment access and environment-specific semantic
  branching in domain/contract/observability packages.
- `.github/pull_request_template.md` references the audit/observability checklist.
- Backup scope: `docs/ops/backup-scope.md`.
- Restore drill: `docs/ops/restore-drill.md`.
- Fail-closed incident/degradation runbook: `docs/ops/incident-runbook.md`.
- Environment-parity rules: `docs/ops/environment-parity.md`.

## Important correctness boundaries

1. Redis never overrides PostgreSQL truth.
2. Redis webhook pointers are optimization/coordination evidence only and are revalidated against
   the authoritative inbox before replay short-circuiting.
3. Rate limiting never determines whether a domain mutation succeeded; rejected requests do not
   execute domain handlers.
4. Cache entries are derived data and may be discarded at any time.
5. Ephemeral reservations are not inventory reservations and never prove customer-visible
   availability.
6. Metrics/logging/tracing cannot mutate outcomes and are not audit evidence.
7. Feature gates control availability only and must never fork business semantics.
8. Restore procedures must not replay external provider/customer/shipment effects automatically.

## Verification evidence

Final uncached whole-workspace verification on the completed tree:

```text
NX_NO_CLOUD=true NX_DAEMON=false TEST_DATABASE_URL=postgresql://test_spareparts:test_spareparts@127.0.0.1:5544/test_spareparts DATABASE_URL=postgresql://spareparts:spareparts@127.0.0.1:5544/test_spareparts SEED_DATABASE_URL=postgresql://spareparts:spareparts@127.0.0.1:5544/test_spareparts REDIS_HOST=127.0.0.1 REDIS_PORT=6388 REDIS_TEST_DB=15 REDIS_KEY_PREFIX=test:idempotency: npx nx run-many -t typecheck,test,build --all --skip-nx-cache
```

Result: **passed** for all 9 workspace projects and the Prisma generation dependency.

- API: **41 test files passed, 294/294 tests passed**.
- Worker: **3 test files passed, 9/9 tests passed**.
- Storefront, admin, tenant UI, contracts, db, observability, and worker typecheck/test/build targets
  completed successfully through the uncached Nx run.
- Worker compiled startup smoke emitted a structured disabled-by-default startup line.
- Redis primitive integration, distributed-lock, key-policy, rate-limit, observability,
  runtime-config, and payment webhook replay-pointer tests are included in the passing API/worker
  suites.

Additional verification:

- root ESLint quiet mode passed with zero errors;
- lint tooling regression suite passed 15/15;
- environment-parity check passed;
- Prettier check passed;
- `git diff --check` passed.

## Operational caveats

- The CI workflow is now present, but GitHub branch protection must be configured remotely to make
  the `quality gates` job required. Local Git cannot prove or mutate remote protection settings.
- `docker-compose.yml` provides local Redis without authentication for development. Production must
  use environment-specific Redis credentials/ACLs through the secret owner process.
- The worker is a validated skeleton, not yet a production queue consumer. Durable queues/schedulers
  require an explicit later design so retries cannot create duplicate external effects.
- In-process metrics are baseline hooks only. Exporters/scraping dashboards are deployment follow-up.
- Backup/restore documents define the required drill; they do not substitute for executing the drill
  in each real deployment environment.
- Live Chapa/Telebirr hosted-checkout smoke remains blocked until a public HTTPS API host or tunnel
  exists; this is tracked separately in the Phase 6 payment operations memo.
