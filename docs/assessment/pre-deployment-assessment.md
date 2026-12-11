# Pre-Deployment Architecture, Performance and Infrastructure Assessment

Status: assessment only — no implementation performed. Evidence labels:
**[measured]** taken from running systems on this machine; **[code]** verified
in source; **[estimate]** reasoned projection; **[assumption]** unverified.

## A. Executive summary

The application is architecturally in better shape for lean deployment than
the task brief anticipated. The highest-cost infrastructure component is not
the application — it is Elasticsearch, which idles at ~940 MB RSS on this
machine against a development catalog, before any production load
**[measured: docker stats, 2026-12-10]**. The application itself is light:
the API dev process holds ~14–45 MB RSS, Postgres ~150 MB, Redis ~5 MB
**[measured]**.

The single most consequential finding: **the platform can launch on one small
VPS (4 vCPU / 8 GB) with Elasticsearch disabled, if — and only if — a
PostgreSQL-backed search adapter is implemented behind the existing adapter
boundary.** Without that adapter, search is either absent (marketplace-critical
feature missing) or costs ~1 GB RAM plus JVM overhead, roughly doubling the
memory floor of the entire deployment.

Everything needed for configuration-driven deployment profiles already exists
in pattern form: media storage already selects filesystem vs S3 purely by
environment (`MEDIA_S3_BUCKET`), schedulers already use PostgreSQL advisory
locks (no external coordination service), and the search module already
isolates Elasticsearch behind a single adapter class. The work is replication
of proven patterns, not invention.

Decisions requiring your attention:

1. **Approve PostgreSQL search adapter as the launch configuration** (P0) —
   the enabler for the lean profile. Effort: medium. Risk: relevance quality
   differences must be accepted explicitly.
2. **Decide the media storage posture for launch**: persistent volume on the
   VPS (simplest, backup-coupled) vs external object storage (S3-compatible).
   The code supports both today with zero changes.
3. **Accept or remediate the per-query transaction cost of RLS context
   propagation** — every Prisma operation opens an interactive transaction
   with 3–5 `set_config` round trips. Correct as designed; it is the price of
   the isolation model. It caps per-connection throughput and matters for
   sizing, not correctness.
4. **The API has no production Dockerfile** — the three UI apps have
   monorepo-incompatible template Dockerfiles that cannot build as written.
   Container work is unavoidable before any deployment.

## B. Optimization inventory

### B-1. Per-query RLS transaction amplification

- **Reference:** `apps/api/src/prisma/auth-context.extension.ts` (lines ~560–620)
- **Current behavior:** every Prisma operation — including single-row reads —
  opens an interactive transaction, issues 3–5 `set_config` round trips, then
  executes the operation on the transaction client.
- **Problem:** a logical "query" costs 4–6 network round trips instead of 1.
  At 1 ms network latency this caps one connection at ~150–250 logical queries
  per second; co-located DB keeps latency low but the amplification is
  structural **[code]**. Interactive transactions also hold connections
  longer, reducing effective pool capacity.
- **Evidence:** source inspection; no batching fast path exists.
- **Improvement:** (a) co-locate Postgres with the API (planned anyway) —
  round trips cost microseconds; (b) add a batch API so multi-query service
  operations share one context-establishing transaction — several already do
  via explicit `$transaction`; (c) long-term, investigate pgBouncer in
  transaction mode compatibility (session variables are transaction-scoped,
  which is compatible by design since `set_config(..., true)` is
  transaction-local).
- **Benefit:** mostly latency floor and pool efficiency; not a launch blocker
  on a single server.
- **Complexity:** low for (a); medium for (b). **Regression risk:** high if
  batching bypasses context — must not weaken isolation. **Priority: P2**
  (accept for launch; optimize when measured load justifies).

### B-2. Pricing and stock carried in `Variant.attributes` JSON

- **Reference:** `apps/api/src/modules/catalog/services/product-catalog.service.ts`;
  schema `Variant.attributes Json?`
- **Current behavior:** price and stock live in an unindexed JSON blob,
  acknowledged in-code as temporary "until Domain J (pricing) is implemented".
- **Problem:** cannot index, range-filter, sort, or aggregate by price;
  prevents SQL-backed price filtering in PostgreSQL search; JSON extraction
  per row in application memory.
- **Evidence:** schema and service code **[code]**.
- **Improvement:** this is Domain J scope — a settled architectural deferral,
  not an accident. Do not reopen casually. For the search adapter, structured
  filters (category, fitment, part number, SKU) carry the marketplace
  discovery load; price sorting can be deferred or implemented in-application
  over paginated slices.
- **Priority: P3** (post-launch Domain J work; note as constraint on search
  feature parity).

### B-3. Dead infrastructure: `CacheAsideService` has zero consumers

- **Reference:** `apps/api/src/redis/cache-aside.service.ts`
- **Current behavior:** fully implemented cache-aside service; no module or
  service injects it **[code: grep for consumers returns only the definition]**.
- **Problem:** dead code misleads infrastructure assessment — Redis is not
  actually used for caching anywhere.
- **Improvement:** none required for launch. Either wire it where read
  amplification is measured (catalog hot reads) or delete it. Do not let its
  existence inflate Redis's apparent necessity.
- **Priority: P3** (hygiene; zero launch impact).

### B-4. Offset pagination throughout; no cursor pagination

- **Reference:** `order.repository.ts` lines ~358–380, ~625–665;
  search pagination is page/limit based.
- **Current behavior:** `skip`/`take` offset pagination with parallel
  `count()` — two queries per list, deep offsets scan-and-drop rows.
- **Problem:** at marketplace scale deep pages degrade linearly. At launch
  scale (thousands of rows) this is irrelevant.
- **Improvement:** cursor/keyset pagination on hot list endpoints when data
  volumes justify; the `count()` parallel query is fine and already batched.
- **Benefit:** only meaningful beyond ~100k rows per tenant. **Priority: P3**
  — explicitly reject premature implementation now.

### B-5. Order list endpoints over-fetch relations

- **Reference:** `order.repository.ts` — list queries `include` items,
  statusHistory, payments, fulfillments, paymentCoverageProjection per row.
- **Problem:** N rows × 4–5 relations each; list pages of 20 orders can
  hydrate hundreds of rows. Acceptable at launch volume; worth a list-projection
  (id, status, total, date, coverage) later.
- **Priority: P3** (measure first; payloads are small in practice).

### B-6. Dockerfiles are template artifacts that cannot build the monorepo

- **Reference:** `apps/storefront/Dockerfile`, `apps/merchant-dashboard/Dockerfile`,
  `apps/platform-admin/Dockerfile`
- **Current behavior:** React Router template defaults. They `COPY ./package.json`
  per-app and `npm ci` — the lockfile is at the repo root and workspace deps
  (`@spareparts/contracts`, `@spareparts/ui`) are not publishable packages;
  builds will fail as written **[code]**. The API has no Dockerfile at all.
- **Improvement:** P0 — write root-context multi-stage Dockerfiles. API:
  node-alpine, nx build artifacts plus workspace packages. Storefront: SSR
  server required (node). Merchant/admin: **SPA mode (`ssr: false` in both
  react-router configs [code]) — they build to static files and need no Node
  server at all**; serve via Caddy/nginx static hosting, eliminating two node
  processes and their memory entirely.
- **Benefit:** merchant + admin runtime memory → ~0 (static files); smaller
  attack surface; simpler process supervision.
- **Complexity:** low-medium. **Regression risk:** low — verify SPA auth
  flows unaffected (they are pure client-side bearer-token apps already
  [code: `Authorization: Bearer` header injection, no cookie dependency]).
- **Priority: P0** (deployment blocker regardless of everything else).

### B-7. No image optimization pipeline

- **Reference:** media module — direct-to-storage uploads, no transform stage
  **[code: no sharp/imagemin dependency anywhere]**.
- **Problem:** merchants will upload multi-MB phone photos; storefront serves
  them raw. Bandwidth cost at 8–10 Mbps staging / low-end client devices is
  real; storage cost trivial at launch volume.
- **Improvement:** P2 — thumbnail generation at confirm-time (sharp in a
  bounded worker pass, or client-side canvas downscale before upload). The
  upload-intent architecture makes server-side transform insertion clean.
- **Priority: P2** — needed before real merchant onboarding, not before staging.

### B-8. Search input behavior is already correct

- **Reference:** `apps/storefront/app/shell/search-box.tsx` — 300 ms debounce,
  abortable signals in the API client **[code]**.
- **Conclusion:** no action. Example of an area already sufficiently efficient.

### B-9. Merchant/admin bundles are already route-split

- **Reference:** `build/client` output — per-route chunks (`audit-*.js`,
  `card-*.js` etc.); total client payload ~2.3–2.4 MB across all chunks, but
  initial load is only entry + route chunk **[measured]**.
- **Conclusion:** adequate. Compression at the reverse proxy (gzip/brotli) is
  the remaining free win — Caddy does this by default. No app work needed.

### B-10. Schedulers are already deployment-safe

- **Reference:** `payment-reconciliation.scheduler.ts`,
  `search-projection-sync.scheduler.ts`
- **Current behavior:** PostgreSQL advisory-lock coordinated (exactly-one
  executor across horizontal workers), env-tunable intervals (60 s / 30 s
  defaults), disable switches, graceful no-op when disabled **[code]**.
- **Assessment:** correct design for multi-instance future; harmless on one
  instance. Intervals are aggressive for idle periods — reconciliation every
  60 s against zero pending payments is a few cheap queries, negligible.
  Optionally raise intervals in lean profile env config; no code change.
- **Priority: P3** (env tuning only).

### B-11. Elasticsearch client retry posture is restrained

- `maxRetries` default 1, timeout 5 s **[code: es.config.ts]** — no retry
  storm risk. When ES is down, `executeWithSearchAvailability` converts to a
  domain `SearchUnavailableError` → HTTP 503 on search only **[code:
  search.service.ts]**. Health readiness does NOT include Elasticsearch — the
  API stays ready and serving non-search traffic when ES dies **[code:
  health.service.ts — only postgres+redis checked]**. This is exactly the
  correct failure posture and simplifies the disable-ES deployment question.

## C. Infrastructure dependency matrix

| Dependency                         | Responsibilities                                                                                  | Classification                                                      | Consumers                                  | Failure behavior                                                     | Lean alternative                                                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL 16                      | System of record, RLS enforcement, sessions, idempotency records, advisory locks, audit           | **Essential**                                                       | Everything                                 | Total outage (correct: fail-closed)                                  | None — irreplaceable                                                                                                                                                                                                           |
| Redis 7                            | Rate limiting, distributed locks (payments), checkout idempotency coordination, security counters | **Essential-for-security** (conditional-per-feature at small scale) | rate-limit interceptor, payments, checkout | Readiness fails closed; mutations blocked                            | In-memory rate limiting is acceptable at single-instance scale for _some_ buckets, but payment/lock responsibilities must not go volatile **[code: distributed-lock.service.ts guards payment sessions]** — see analysis below |
| Elasticsearch 8.15                 | Product discovery search only                                                                     | **Optimization** — replaceable                                      | search module, search-admin projection     | Search 503s; rest of API unaffected **[code verified]**              | PostgreSQL FTS/trigram adapter — primary recommendation                                                                                                                                                                        |
| Object storage (S3)                | Product media binaries                                                                            | **Conditional** — only if filesystem volume unacceptable            | tenant-catalog media                       | Uploads fail; existing media reads fail if misconfigured             | Persistent local volume — already implemented as default adapter                                                                                                                                                               |
| Resend (email)                     | Order confirmations, invites                                                                      | **Conditional** — transactional email                               | mail service                               | `log` provider dev fallback exists; production needs _some_ provider | Any SMTP/API provider; small surface                                                                                                                                                                                           |
| Payment providers (Chapa/Telebirr) | Hosted payment processing                                                                         | **Conditional** — feature-gated in practice                         | payments module                            | COD/bank-transfer unaffected                                         | Explicitly disable per feature registry if not launch-ready                                                                                                                                                                    |

### Redis analysis (detail)

Actual measured footprint: **5 MB RSS, zero persistence configured**
(`--save '' --appendonly no` in compose) **[measured/code]**. The economic
question inverts: Redis at this footprint costs almost nothing — less than
the engineering cost of building and maintaining PG-backed rate limiting and
lock providers, and far less than the risk of weakening payment coordination.
**Recommendation: keep Redis in all profiles.** Classify individual
responsibilities honestly: distributed locks and payment idempotency are
security/correctness-critical (never volatile-substitutable); rate limiting
could theoretically go in-memory at single-instance scale but the saving is
~5 MB RAM — firmly not worth it.

### Elasticsearch activation conditions (measurable triggers)

Activate ES when any of these are measured, not before:

- PostgreSQL search p95 latency exceeds ~800 ms at P95 under realistic
  workload at launch catalog size, after index tuning; or
- Catalog exceeds ~100k products AND search becomes a top-3 CPU consumer on
  the database host (competing with transactional integrity work); or
- Relevance quality complaints become a measurable business problem (search
  is the discovery spine of a parts marketplace — this judgment is yours,
  not purely technical); or
- Multi-language/morphological requirements emerge that pg cannot serve
  (Amharic analysis is weak in both ES default and pg — a separate question).

Rolloff cost note: the adapter boundary means activation is a deployment
change, not a migration project — provided the pg adapter implements the same
`SearchExecutionRequest`/`SearchResultEnvelope` contract.

## D. Deployment profile assessment

### Profile A — Lean: FEASIBLE with one implementation (pg search adapter)

Single-server docker-compose. Required changes:

1. **PostgreSQL search adapter** implementing the existing adapter interface
   (the ES adapter is interface-shaped `[code]` but bound concretely — the
   module wiring needs a provider-selection factory: `SEARCH_PROVIDER=postgres|elasticsearch`).
   Feasibility evidence for pg-backed search quality:
   - `PartNumber.normalizedValue` is already indexed with B-tree **[code:
     schema]** — OEM/SKU exact and prefix lookup is already a solved access
     pattern.
   - `FitmentEdge` has `[vehicleId, kind]` and `[tenantId, productId]` indexes —
     structured fitment filtering is relational, not textual, and was never
     ES-dependent conceptually.
   - Name/description text search needs `pg_trgm` GIN indexes + FTS
     configuration; synonyms/relevance config from
     `search-relevance-config.service` can be applied in-SQL (synonym expansion
     is already application-side input to the adapter).
   - Contract parity: the response envelope (`authoritative: false,
consistency: 'eventual'`) is adapter-neutral **[code]**. One semantic
     difference: pg search reads the system of record — it is _more_
     consistent than ES, not less; the envelope's honesty markers still hold.
   - Visibility filters (`visibilityFiltersForContext`) translate directly to
     SQL `WHERE` clauses **[code]**.
   - Effort estimate: 3–5 focused days including relevance parity tests and
     the provider-selection wiring.
2. **Production Dockerfiles** (B-6) — unavoidable regardless.
3. Static serving for the two SPA apps through the reverse proxy.
4. Media on a persistent volume with backup inclusion.

Estimated steady-state memory (single server, all-in):

| Component                    | Idle RSS estimate | Confidence                                                                 |
| ---------------------------- | ----------------- | -------------------------------------------------------------------------- |
| Postgres 16                  | 150–250 MB        | measured baseline + headroom                                               |
| Redis 7                      | 5–20 MB           | measured                                                                   |
| NestJS API (production node) | 150–350 MB        | estimate: prod node + framework; dev measured lighter but ts-node distorts |
| Storefront SSR server        | 100–200 MB        | estimate                                                                   |
| Caddy/reverse proxy          | 20–50 MB          | estimate                                                                   |
| OS + docker + supervision    | 400–600 MB        | estimate                                                                   |
| **Total**                    | **~0.9–1.5 GB**   | fits 4 GB minimal; comfortable in 8 GB                                     |

### Profile B — Standard: FEASIBLE, incremental

Add Elasticsearch (+1–1.5 GB heap+offheap), external object storage, expanded
monitoring. No application changes beyond `SEARCH_PROVIDER=elasticsearch` and
running the projection sync — which already exists. This is the natural
post-traffic upgrade, sized at 8 GB RAM minimum, 16 GB comfortable.

### Profile C — Scaled: architecturally compatible, not yet engineered

Horizontal API scaling is already safe by design (advisory-lock schedulers,
stateless auth, RLS context per transaction). Missing for real scale-out:
pgBouncer/managed PG, shared nothing re: media (object storage mandatory),
load balancer, multi-AZ. This is demand-triggered work — do not build now.

## E. Resource sizing matrix

Per-service (single-node docker deployment, production-ish settings):

| Service                    | CPU idle/peak             | RAM idle/peak                       | Disk                                                                                                                                                                                                    | Notes                                                     |
| -------------------------- | ------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Postgres                   | 1–5% / 100–200% of 1 core | 150 MB / 1–2 GB under load          | 5 GB initial + growth; IOPS modest at launch scale                                                                                                                                                      | `shared_buffers` default fine at this size                |
| Redis                      | ~0% / 10%                 | 5–20 MB                             | negligible (no persistence needed for its uses — verify lock/idempotency durability posture: AOF-off is correct for rate limits but payment locks prefer `appendonly yes` — cheap at this write volume) | consider enabling AOF for correctness margin              |
| API                        | 1–3% / 100–400%           | 150–350 MB / 500 MB                 | image ~300–500 MB                                                                                                                                                                                       | node single-thread event loop; concurrency via evented IO |
| Storefront SSR             | 1% / 50–100%              | 100–200 MB                          | image ~200 MB                                                                                                                                                                                           |                                                           |
| Static SPA serving         | ~0                        | ~10 MB (caddy)                      | 5 MB assets                                                                                                                                                                                             |                                                           |
| Elasticsearch (if enabled) | 2–5% / 200%+              | **940 MB measured idle** / 1.5–2 GB | 2–10 GB                                                                                                                                                                                                 | heap 512m + offheap; the whale                            |
| Caddy                      | ~0 / 10%                  | 20–50 MB                            | negligible                                                                                                                                                                                              | TLS termination + compression                             |

Server-configuration viability:

| Config        | Verdict                                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 vCPU / 4 GB | Profile A feasible with care: ~1.5 GB app footprint + DB headroom; no ES possible; tight during reindex/backup windows. Acceptable for a controlled launch |
| 4 vCPU / 8 GB | **Recommended launch target.** Profile A comfortable; even ES-enabled possible if search proves need early, at reduced headroom                            |
| 4–6 / 12 GB   | Headroom for ES + heavier DB buffers; overkill initially                                                                                                   |
| 8 / 16 GB     | Profile B standard                                                                                                                                         |
| 8–16 / 32 GB  | Profile C territory; unjustified now                                                                                                                       |

Database connections: Prisma default pool (~num_cpus×2+1 ≈ 9–17). Interactive-
transaction amplification (B-1) means pool occupancy is higher per request
than raw query time suggests. At launch scale this is fine; watch pool
exhaustion as first scaling symptom. **[estimate, medium confidence]**

## F. Desktop staging feasibility (Dell OptiPlex 990-class, i5, 8 GB, HDD)

The machine can absolutely run the full stack including Elasticsearch for
verification purposes — 8 GB is enough for the idle footprint (~2.5 GB with
ES). What it cannot do is represent production performance:

- **HDD is the dominant distortion.** Random I/O on a spinning disk is ~100×
  slower than any cloud SSD/NVMe. Database latency measurements on this disk
  are meaningless for cloud sizing — pessimistic by a large factor for reads,
  unpredictable for write flushes. **A 256–512 GB SATA SSD (~$20–40 equivalent)
  is the single highest-value hardware purchase** — it makes the lab evidence
  directionally useful rather than misleading.
- RAM: 8 GB suffices for Profile A simulation with room to spare. 12–16 GB is
  beneficial only if you want to simulate Profile B (with ES) under concurrent
  load.
- Network: 8–9.5 Mbps down is not the constraint — **upload bandwidth is**,
  since the server _sends_ responses. Ethio Telecom FBB upload is often
  10–20% of download (~1–2 Mbps). At 1 Mbps upload, one 100 KB API response
  saturates the link for ~1 s. This is fine for functional staging and even
  payment webhook testing, but makes any load testing over the public path
  meaningless. **Load test over LAN only; use the public path solely for
  reachability/webhook validation.**
- No backup power: acceptable for staging. Use `docker update --restart
unless-stopped` and UPS-grade journaling filesystem choices (ext4 default
  is fine); expect occasional hard stops.
- VPS simulation technique: use docker compose `deploy.resources.limits` to
  cap memory per service to the target VPS allocation (e.g., simulate 4 GB by
  limiting the compose project to ~3 GB total across services), and
  `cpuset`/`cpus` to cap CPU. This produces honest _contention_ behavior even
  though absolute disk/network speed differs.
- Migration path to Ethiopian cloud: identical compose file + images; only
  env config and volume restoration differ. Keep this property by never
  baking host-specific values into images.

## G. Benchmarking plan

Harness: k6 (single binary, scriptable, no infrastructure) running from a
second machine on the LAN against the staging box. Existing
`tooling/perf-smoke.mjs` already demonstrates the measurement pattern — extend
that philosophy rather than adding framework complexity.

Data volumes: seed synthetic catalogs at 1k / 10k / 50k / 100k products via a
purpose-built bulk seeder (direct SQL copy for speed, respecting schema
invariants). 500k is unnecessary for launch decisions — defer. Include
realistic ratios: ~10 variants/product avg 2–3, fitment edges ~5–20 per
product (this dominates row counts), media 2–5 per product, orders growing
at simulated rate.

Workload mix (concurrent): 60% catalog browse/search, 20% product detail,
10% auth+account, 7% cart/checkout, 3% merchant/admin operations. Concurrency
ladder: 5 → 20 → 50 concurrent virtual users; hold each 5 minutes. At a
parts-marketplace launch these levels already exceed realistic early demand
by an order of magnitude **[assumption — validate against your business
projections]**.

Measure per scenario: p50/p95/p99 latency, error rate, per-service CPU/RSS
(docker stats sampling), pg `pg_stat_statements` top queries, connection pool
occupancy. Compare `SEARCH_PROVIDER=postgres` vs `elasticsearch` at 10k/50k/
100k under identical data — this is the decision-grade experiment for the ES
question. Invariant protection: run benchmarks against synthetic tenants
only; the suite must include correctness spot-checks (stock consistency
after concurrent checkout, no cross-tenant leakage in search results) — treat
these as pass/fail gates, not observations.

Upgrade triggers (measurable): sustained CPU > 70% at ordinary load; pg
active connections > 80% of pool; p95 search > 800 ms after tuning; memory
pressure causing swap; disk I/O wait > 20% sustained.

## G-2. Data sovereignty and portability (brief section 8)

External service inventory and residency posture **[code-verified unless noted]**:

| Dependency                                           | Residency implication                                                                                                          | Mitigation                                                                                                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resend (email API)                                   | Customer email addresses and order content leave Ethiopia                                                                      | Transactional email is operationally necessary; content is transactional not bulk PII. Document in compliance review; SMTP self-hosting is possible later but harms deliverability           |
| Chapa / Telebirr                                     | Ethiopian payment providers — domestic processing by design **[assumption: verify provider data terms]**                       | Aligned with sovereignty goals                                                                                                                                                               |
| S3-compatible object storage                         | Provider-dependent — no Ethiopian region exists for major clouds                                                               | Use Ethiopian VPS-attached storage (default filesystem adapter) at launch; if external storage is later needed, evaluate regional providers or self-hosted MinIO on Ethiopian infrastructure |
| Elasticsearch/Postgres/Redis                         | Self-hosted on your infrastructure — no external processing                                                                    | None needed                                                                                                                                                                                  |
| Container base images (node-alpine, postgres, redis) | Build-time pulls only; no runtime data flow                                                                                    | Optionally mirror to a local registry for rebuild independence                                                                                                                               |
| Observability                                        | Entirely in-process/self-hosted — no external telemetry SaaS exists in the codebase **[code verified: no sentry/datadog/etc]** | Maintain this boundary deliberately                                                                                                                                                          |

Portability: the stack is fully dockerized open-source components with no
vendor-specific services anywhere. Migration between Ethiopian VPS providers
is: provision host → install docker → copy compose/env → restore pg_dump +
media volume → cut DNS. The only vendor-shaped surfaces are payment providers
(domestic, intentional) and email (small, abstracted behind `MailProvider`
interface **[code]**).

No foreign processing of production personal data is introduced by any
recommendation in this report.

## G-3. Governance alignment review (brief section 9)

Checked against settled decisions — no contradictions found:

- **Domain AF:** the feature availability registry (REL16-020) is _enabled_ by
  this assessment, not contradicted — `SEARCH_PROVIDER` states and payment
  provider enablement become registry entries with evidence.
- **Search architecture:** the pg adapter does not reopen the ES decision —
  ES remains fully implemented and activatable. Phase 9's deferral notes
  explicitly anticipated deployment-driven selection. The assessment honors
  index boundary rules (no prices/credentials/inventory quantities in search
  projection — the pg adapter must apply the same `index-boundaries` rules).
- **Payments/escrow:** nothing herein touches payment semantics. The public-URL
  smoke is already documented as the correct next step in the payments memo.
- **RLS/isolation:** no recommendation weakens RLS; B-1 explicitly forbids
  batching that bypasses context. Benchmarking is constrained to synthetic
  tenants with isolation spot-checks as gates.
- **Redis coordination:** Phase 8's Redis coordination decisions are affirmed
  (kept in all profiles) rather than reopened.
- **Carrier/fulfillment boundaries:** untouched; internal model is the launch
  posture as already decided.
- **Facets in search:** remain disabled per Phase 9's side-channel analysis —
  the pg adapter must not implement aggregations either.

One tension requiring your awareness (not a contradiction): the lean profile's
pg-search freshness is _stronger_ than ES (system-of-record reads), which makes
the eventual ES migration slightly harder to justify on consistency grounds —
the honest framing is that ES activation is about relevance quality and
database CPU offload, never consistency.

## H. Prioritized implementation roadmap

### P0 — deployment blockers

1. **Production container images** (API + storefront node images; static
   builds for the two SPAs). Effort: 2–3 days. Acceptance: `docker compose up`
   on a clean host yields a fully working system; images built from repo-root
   context.
2. **PostgreSQL search adapter + `SEARCH_PROVIDER` selection.** Effort: 3–5
   days. Acceptance: contract-parity test suite passes identically against
   both adapters for structured filters; relevance delta documented; tenant
   isolation regression suite green against pg adapter.
3. **Reverse proxy + TLS topology** (Caddy recommended: automatic TLS,
   compression, static serving, minimal config). Effort: 1 day.

### P1 — before infrastructure qualification

4. Feature availability registry entries reflecting provider selection
   (ties into REL16-020 — the registry should _reference_ these env-driven
   capabilities; do not duplicate machinery).
5. Redis AOF persistence for lock/idempotency correctness margin.
6. Bench-seeding tooling + baseline measurement run on staging hardware.

### P2 — beneficial before launch

7. Image optimization pipeline (thumbnails at upload-confirm).
8. Public-URL payment smoke completion (already documented in the payments
   memo) once staging has a public HTTPS endpoint — this unblocks Chapa/
   Telebirr as _enabled_ features at launch.
9. Scheduler interval tuning in lean env config.

### P3 — post-launch / demand-driven

10. Cursor pagination on hot lists. 11. Order list projections. 12. Cache-aside
    consumer wiring or removal. 13. RLS batch fast-path analysis. 14. Domain J
    pricing normalization. 15. Real carrier integrations.

### Reject (do not do)

- Replacing Redis with in-memory/PG alternatives: engineering cost and
  correctness risk vastly exceed the ~5–20 MB saving.
- Dual search implementations with divergent behavior: the pg adapter must
  satisfy the _same contract_; no feature forks.
- Microservices decomposition, Kubernetes, or any orchestration platform:
  negative value at this scale.
- Premature CDN/edge caching for a single-region Ethiopian launch audience.

## I. Revised release sequence

Insert one focused phase before 16/17:

**Phase 15.5 — Deployment enablement (working name):**

1. P0 items above (containers, pg search, proxy topology).
2. Desktop staging lab setup (Ubuntu + docker + compose profile) with
   resource caps simulating the 4 GB target.
3. Baseline benchmark run at 10k/50k catalog sizes; evidence recorded.
4. Payment public-URL smoke via staging tunnel; feature availability states
   decided from evidence.
5. Then Phase 16 (governance artifacts become concrete: the feature registry
   reflects real measured capability; the cutover plan references a real
   environment) and Phase 17 (drills against real staging infra).

Phases 16/17 shrink substantially in this ordering because their documents
stop being hypothetical — the cutover plan is a runbook for infrastructure
that exists, and the feature registry entries carry measured evidence.
