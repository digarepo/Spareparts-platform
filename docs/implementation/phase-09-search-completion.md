# Phase 09 — Search Completion

Status: implementation completed on `feat/phase-09-search`; verification passed and integration is ready.

Phase 9 implements the governed search foundation for catalog discovery while preserving the
hard architectural boundary that search is derived, eventually consistent, non-authoritative,
and replaceable. PostgreSQL remains the source of truth for catalog, tenancy, orders, inventory,
payment, fulfillment, and governance state. Elasticsearch contains only rebuildable projections.

## Completed scope

### Contracts and domain boundaries

- Added the public search contract module under `packages/contracts/src/search` and exported it
  through `@spareparts/contracts/search`.
- Search visibility context is explicit and validated:
  - `customer`, `tenant`, or `platform` scope;
  - actor identifier;
  - tenant identifier exactly when tenant-scoped.
- Query contracts support bounded text query, category filters, attribute filters, pagination,
  and bounded sort options.
- Query-string numeric pagination is coerced at the HTTP boundary and then validated by the
  canonical contract schema.
- Unsafe commercial/operational attribute filters such as price, inventory, payment, conversion,
  revenue, and tenant manipulation keys are rejected.
- Response envelopes explicitly include:
  - `authoritative: false`;
  - `consistency: 'eventual'`;
  - best-effort `asOf` metadata;
  - bounded warnings;
  - conceptual explainability metadata.
- Domain query normalization, visibility evaluation, neutral ranking rules, projection planning,
  document construction, and search availability guarding live under `domains/search`.
- The domain-facing search service port is defined at
  `domains/search/src/ports/search.port.ts` and re-exported through the domain package.

### Elasticsearch infrastructure

- Added the nested workspace package `packages/infra/search` as
  `@spareparts/search-infrastructure`.
- Root workspaces now include `packages/infra/*`; Nx recognizes and verifies the package.
- Elasticsearch configuration is validated at API/worker startup with explicit URL, timeout,
  retry, and product-alias bounds.
- The client is injectable/testable and does not affect PostgreSQL, checkout, payment, inventory,
  fulfillment, or readiness correctness.
- Implemented a shared-index tenant-isolation strategy with mandatory visibility filters:
  - customer: only `status = published`;
  - tenant: exact `tenant_id` match;
  - platform: read-only observational cross-tenant visibility.
- Aggregations/facets are intentionally not exposed because tenant-specific counts can become a
  side channel.
- Product mappings/analyzers are deterministic and versioned. Dynamic unmapped fields are disabled.
- The index boundary rejects payment, escrow, credentials/secrets, raw inventory quantities,
  allocation state, pricing, conversion, and platform-revenue data.
- Ranking is limited to neutral fields (`name`, `description`, `sku`, `category`, `attributes`),
  bounded weights, deterministic sort tie-breakers, and conceptual explainability. Pricing,
  inventory, conversion, payment outcome, tenant profitability, and platform revenue are forbidden.
- Adapter weight validation is defense-in-depth even though writes are already governed.

### Persistence, governance, and RLS

- Added `search_index_metadata` for logical index/version/mapping/rebuild state.
- Added versioned `search_relevance_config` for governed synonyms and neutral field weights.
- Added immutable `search_audit_log` for relevance and index lifecycle changes.
- Added migration `20261127160000_add_search_governance_schema`.
- Added hardening migration `20261127161000_harden_search_governance_invariants` with database
  invariants for:
  - at most one building product index per logical index/entity;
  - at most one active product index per logical index/entity;
  - at most one active relevance-config version per scope/key.
- Added `packages/db/rls/062-search-governance-policies.sql`:
  - RLS enabled and forced on all search governance tables;
  - default-deny behavior;
  - platform governance policies;
  - tenant read isolation for global/own-tenant config only;
  - explicit internal-system projection policies for approved catalog source reads;
  - immutable audit triggers;
  - immutable relevance-version identity/content triggers;
  - immutable index identity/version/mapping triggers.

### API and operations

- Added:
  - `GET /search`;
  - `GET /search/products`.
- Visibility context is derived only from verified authentication or explicit anonymous customer
  context. Query parameters, filters, and client-supplied identity/tenant headers are never used
  to infer visibility.
- Invalid/expired bearer tokens fail instead of silently downgrading to anonymous search.
- Invalid blank discovery, malformed attribute JSON, unsafe filters, and invalid pagination fail
  before Elasticsearch is queried.
- Provider failure returns search-only HTTP 503; it does not affect catalog browsing, checkout,
  payment, inventory, fulfillment, or health correctness.
- Unsafe provider results are revalidated against visibility policy and suppressed fail-closed.
- Search routes are classified as bounded public-discovery rate-limit surface. Admin search routes
  are platform surface. Rate limiting remains protective and non-semantic.
- Existing low-cardinality observability applies without logging tenant-sensitive query content or
  influencing eligibility/ranking.

### Platform governance endpoints

Added platform-only endpoints:

- `POST /admin/search/synonyms`
- `POST /admin/search/weights`
- `POST /admin/search/reindex`
- `GET /admin/search/index-status`

Governance behavior:

- only verified platform scope can access them;
- synonym/weight writes supersede prior active versions rather than mutating them;
- operator reasons are persisted in immutable audit rows;
- index rebuild start/completion/failure writes immutable audit rows;
- rebuild creation is serialized by both application checks and database partial unique invariants;
- the rebuild scans only approved catalog projection fields through an explicit internal-system
  boundary;
- bulk writes use stable product IDs, making retries idempotent;
- physical indexes are versioned as `<alias>-v<version>` and activated through alias swap;
- indexed/source document counts are verified before activation.

### Worker projection foundation

- Added the tenant-safe `search-product-projection` worker job.
- Explicit projection triggers are enumerated for publication, unpublication, catalog updates,
  taxonomy changes, and governed rebuilds.
- Projection jobs validate tenant context, reject cross-tenant facts, use stable document identity,
  and are retry-safe without duplicate documents.
- The job is registered in the Phase 8 worker skeleton. There is still no production queue/event
  consumer; see deferred work below.

### Operational documentation

- Reindex playbook: `docs/ops/search-reindex-playbook.md`.
- Human search change-log standard: `docs/ops/search-change-log.md`.
- API surface classification updated for search discovery and platform governance routes.
- `.env.example` documents safe Elasticsearch placeholder configuration.

## Important correctness boundaries

1. Search is never authoritative and never determines correctness, authorization, inventory,
   pricing, order eligibility, payment, escrow, or fulfillment behavior.
2. Search indexes are derived projections and can be discarded/rebuilt from PostgreSQL.
3. Missing or ambiguous visibility context fails closed.
4. Customer search exposes only intentionally published catalog data.
5. Tenant search is exactly scoped to the verified active tenant.
6. Platform search is observational/read-only and does not collapse tenant operational authority.
7. Ranking affects ordering only and must not change eligibility.
8. Telemetry/rate limiting never influence search meaning or domain truth.
9. Search unavailability degrades discovery only.
10. Tenants cannot mutate global ranking. Tenant-scoped relevance rows are platform-governed and
    apply only to that tenant's management-search context.

## Verification evidence

Targeted verification completed during implementation:

- Search API boundary e2e: **8/8 passed**.
- Search governance RLS spec: **4/4 passed**.
- Search domain/service/context/rate-limit targeted tests: passed.
- Search infrastructure unit/config tests: **9 passed, 1 environment-gated integration skipped**
  in the normal suite.
- Real Elasticsearch integration smoke with `SEARCH_ELASTICSEARCH_INTEGRATION=true`: **1/1 passed**
  against local Elasticsearch 8.15.0, including customer publication filtering, tenant draft
  visibility, exact tenant isolation, flattened attribute filtering, deterministic mappings, alias
  resolution, and cleanup of the test-created index.
- Worker search projection tests are included in the worker suite: **4 files, 12/12 tests passed**.
- Contracts suite: **4 files, 43/43 tests passed**.
- Migration `20261127160000` and hardening migration `20261127161000` applied successfully to the
  disposable PostgreSQL test database.
- Search RLS policy file applied successfully; search governance tables verified RLS-enabled and
  RLS-forced.
- Database tests proved tenant config isolation, tenant write denial, active-version uniqueness,
  and audit update/delete immutability.
- API production build and artifact verification passed.
- Environment-parity check passed.
- Prettier check for Phase 9 files passed.
- ESLint quiet mode for Phase 9 files passed with zero errors.
- `git diff --check` passed.
- Secret scan over Phase 9 files found no provider keys or private keys.

Final uncached whole-workspace verification command:

```sh
NX_NO_CLOUD=true NX_DAEMON=false \
TEST_DATABASE_URL='postgresql://test_spareparts:test_spareparts@127.0.0.1:5544/test_spareparts' \
DATABASE_URL='postgresql://spareparts:spareparts@127.0.0.1:5544/test_spareparts' \
SEED_DATABASE_URL='postgresql://spareparts:spareparts@127.0.0.1:5544/test_spareparts' \
REDIS_HOST=127.0.0.1 REDIS_PORT=6388 REDIS_TEST_DB=15 \
REDIS_KEY_PREFIX='test:idempotency:' \
npx nx run-many -t typecheck,test,build --all --skip-nx-cache
```

Result: **passed** for all workspace projects.

- API: **46 test files, 321/321 tests passed**.
- Additional final lint, formatting, environment-parity, and diff checks passed.

## Deployment notes

Apply these migrations through the normal migration process:

1. `20261127160000_add_search_governance_schema`
2. `20261127161000_harden_search_governance_invariants`

Then apply or reapply:

```text
packages/db/rls/062-search-governance-policies.sql
```

The disposable test environment also requires the normal reference-data seed (`db:seed`) before
payment/cart end-to-end tests. That pre-existing requirement is unrelated to search but was needed
when the disposable PostgreSQL container was recreated during verification.

Configure Elasticsearch explicitly where defaults are insufficient:

```sh
ELASTICSEARCH_URL=http://localhost:9200
ELASTICSEARCH_TIMEOUT_MS=5000
ELASTICSEARCH_MAX_RETRIES=1
ELASTICSEARCH_PRODUCT_ALIAS=spareparts-products
```

Local development disables Elasticsearch security in Docker Compose. Production must use explicit
authentication/TLS/network controls through deployment configuration; no Elasticsearch credentials
were introduced in this phase.

## Deferred or follow-up work

1. The worker projection job is implemented and registered, but there is still no production-grade
   queue, scheduler, or domain event bus invoking it automatically. That must be designed so
   projection retries never produce duplicate external effects and never make core operations
   depend on search.
2. Incremental projection triggers are explicit domain/job inputs. Until the event/scheduler
   boundary exists, operators should use the governed full reindex endpoint for correctness of the
   derived index.
3. Only product discovery is indexed. Tenant orders, tenant inventory representations, taxonomy
   navigation entities, and platform observational summaries remain future explicit allowlist
   expansions.
4. No shipping/company, payment, pricing, inventory-quantity, authorization-policy, credential,
   lock, or error-trace data may be added to search indexes.
5. Facets/aggregations remain intentionally disabled until a side-channel-safe design exists.
6. Merchant/customer search UI belongs to the frontend phases.
7. Real production Elasticsearch security, snapshots, retention, scaling, and monitoring are
   deployment follow-up work.
8. Live Chapa/Telebirr hosted-checkout smoke remains blocked separately on a public HTTPS API host
   or tunnel and is tracked in the Phase 6 payment operations memo.
