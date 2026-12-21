# Staging acceptance defect register

Living register of defects confirmed (or disproven) during the DIGA staging
acceptance exercise on release `fa7a69276f60ef8c63c2fe759368f7736388a2c3`.
Each entry distinguishes confirmed defects from hypotheses, records evidence,
root cause, remediation paths and verification status. Updated as acceptance
progresses; entries close only after the permanent correction is merged,
released and verified on staging.

Severity scale: critical (deployment/workflow blocked), high (core workflow
degraded), medium (incorrect behavior with workaround), low (cosmetic).

---

## SAD-001 — Storefront static assets unreachable in production image

- **Severity:** critical (storefront unusable: unstyled HTML, dead hydration)
- **Status:** permanent fix implemented, PR open, not yet merged/released
- **Reproduction evidence:** HTTP 200 on `/` but all ~70 discovered same-origin
  assets (JS bundles, CSS, brand SVGs, favicon) returned 404 with
  `text/html` SSR fallback bodies inside the container on DIGA; reproduced
  locally on digest `a030f542…`.
- **Root cause (confirmed):** `@react-router/serve` resolves the relative
  `assetsBuildDirectory = "build/client"` against `process.cwd()`. The image
  ran with `WORKDIR /app`, so assets resolved to `/app/build/client` instead
  of `/app/apps/storefront/build/client`. The SSR wildcard handler masked the
  defect with HTML responses. Prior release verification only asserted
  `GET /` 200 and never requested a referenced asset.
- **Temporary remediation:** Compose override `working_dir` + adjusted
  `command` on DIGA (verified: all 70 assets pass, Chrome renders correctly).
- **Permanent correction:** runtime `WORKDIR /app/apps/storefront` with
  adjusted startup command in `apps/storefront/Dockerfile`; release pipeline
  extended with dynamic asset verification
  (`tooling/verify-storefront-assets.mjs`) and Playwright browser smoke
  (`tooling/verify-storefront-browser.mjs`), both negative-tested against the
  broken published image.
- **Branch/PR:** `feat/storefront-runtime-workdir`, PR #132 (open).
- **Regression coverage:** asset-contract checks in dry-run and runtime
  verification jobs; browser hydration/navigation smoke in CI.
- **Deployment impact:** storefront image only; API, merchant, admin unaffected.

## SAD-002 — Platform admin role taxonomy silently unprovisioned

- **Severity:** critical (platform administration fully inaccessible)
- **Status:** permanent fix implemented locally, not yet pushed/merged
- **Reproduction evidence:** freshly bootstrapped platform administrator with
  completed invitation, profile, MFA and successful login sees "Access not
  permitted — required permission view:dashboard" and an empty navigation.
  Reproduced on a clean production-shaped database provisioned exclusively
  through the runbook path: only 6 of 22 platform permissions existed;
  `platform_admin` held 5 of 22 intended grants.
- **Root cause (confirmed):** `packages/db/ops/platform-staff-roles.sql`
  inserted only 6 platform permission definitions, and its grants CTE
  referenced ~18 codes; the `INSERT … SELECT JOIN Permission` silently
  dropped grants for missing definitions. Additionally the CTE never granted
  `platform_admin` the documented full set at all — the complete matrix
  existed only as out-of-band development database state. Bootstrap validated
  only role existence, so the entire auth lifecycle succeeded with a hollow
  permission set.
- **Temporary remediation:** none applied; correction is additive and safe.
- **Permanent correction:** self-contained transactional ops SQL: complete
  22-code permission catalog, explicit 68-row canonical grant matrix
  (platform_admin = 22 incl. `view:fulfillment` per architecture),
  fail-closed validation (transaction aborts naming missing definitions),
  unexpected-grant detection as WARNING preserving customizations.
  Verified: fresh provisioning, remediation of broken state, idempotency,
  rollback on invalid input, effective permission resolution.
- **Branch/PR:** `fix/platform-iam-provisioning` (local commits `f636dd8`,
  `bd7c47d`; push pending).
- **Regression coverage:** runbook verification queries with exact expected
  counts; provisioning fails loudly on missing references.
- **Deployment impact:** none — database reference data only, no image rebuild.

## SAD-003 — Merchant staff directory pagination count mismatch

- **Severity:** medium (misleading pagination footer)
- **Status:** confirmed defect; fix planned on dedicated pagination branch
- **Reproduction evidence:** merchant staff directory displays an active
  Tenant Owner row while the footer reads "Showing 0 of 0" on DIGA.
- **Root cause (hypothesis, high confidence):** count queries execute under
  the restricted runtime role with RLS scoping that filters rows the page
  query is explicitly authorized to show, or vice versa — count and page
  queries resolve different visibility sets. Requires confirmation on the
  pagination branch.
- **Branch/PR:** pagination branch planned (separate, per scope rules).
- **Deployment impact:** API image only.

## SAD-004 — Media storage volume root-owned; all binary uploads fail

- **Severity:** critical (merchant compliance documents and product media
  uploads impossible)
- **Status:** permanent correction implemented and verified on
  `fix/media-storage-infrastructure` (commit locally, unpushed);
  not yet merged/released
- **Reproduction evidence:** upload intent 201, then generic safe error;
  documents stuck `pending_upload`; admin preview impossible. DIGA
  diagnostics: `/var/lib/spareparts/media` root-owned, zero stored files,
  uid 999 runtime. Proven locally with the exact production digest: `mkdir`
  and `touch` as uid 999 in a fresh named volume fail with EACCES.
- **Root cause (confirmed):** the API image never created the media root, so
  docker initialized fresh named volumes with root-owned mountpoints; nothing
  chowned them. `ensureDirectory`/write stream in
  `PUT /catalog/media-upload/*` failed with EACCES on every binary transfer.
- **Temporary remediation:** one-time manual `chown 999:999` on the DIGA
  volume (verified end-to-end on staging: intent 201, preflight 204,
  transfer 200, completion 201, status active, merchant + admin preview,
  licensing verification).
- **Permanent correction:** Dockerfile creates the media root with runtime
  ownership under a pinned stable uid/gid 999 contract; fresh named volumes
  inherit correct ownership (empirically verified). `MEDIA_STORAGE_PROVIDER`
  reconciled as the authoritative adapter selector. Readiness gains a
  write-free storage access signal. New deployment preflight
  `tooling/verify-media-storage.mjs` (runtime-user CRUD, ownership check,
  free space, optional recreation persistence). Documented one-time legacy
  volume repair. Runbook updated.
- **Branch/PR:** `fix/media-storage-infrastructure` (implementation in
  progress); UX/recovery on `fix/compliance-upload-ux-recovery`.
- **Regression coverage:** media-storage adapter selection spec (5 tests
  incl. fail-closed s3-without-bucket); preflight CRUD/persistence checks;
  write-free readiness storage signal; api build + typecheck verified.
- **Verification status:** local verification complete; empirical fresh-volume
  ownership proof with the production image digest; DIGA end-to-end confirmed
  by the operator after manual repair.
- **Deployment impact:** API image rebuild required; compose/docs changes;
  one-time repair already applied on DIGA.

## SAD-005 — Upload UX misrepresents incomplete documents and cannot recover

- **Severity:** high (evidence integrity misrepresentation, duplicate
  proliferation, no recovery path)
- **Status:** permanent correction implemented and verified on
  `fix/compliance-upload-ux-recovery` (committed locally, unpushed)
- **Reproduction evidence:** four preserved `pending_upload` rows on DIGA
  from before the storage fix; repeated attempts created additional rows;
  rows render like ordinary evidence; no resume or finish-upload path;
  generic error without correlation reference.
- **Root cause (confirmed):** the UI creates a fresh intent per attempt with
  no resume semantics; `pending_upload` rows are display-indistinguishable
  from real evidence; no abandoned-upload retention or cleanup exists; the
  binary-transfer failure surface collapses into the generic error view.
- **Permanent correction (planned/implemented on branch):** upload progress
  and honest state machine, correlation-reference-bearing errors, resume
  against existing rows, duplicate prevention, incomplete-vs-submitted
  distinction, configurable abandoned-upload retention (initially 24h) with
  bounded race-protected cleanup, completion retry semantics.
- **Branch/PR:** `fix/compliance-upload-ux-recovery`.
- **Regression coverage:** controller spec (18 tests: dedupe, resume,
  idempotent completion, content validation); reaper service spec (4 tests:
  absent object, completed bytes never reaped, truncated transfer reaped,
  concurrent completion race); HTTP boundary e2e (8 tests against the real
  filesystem adapter and restricted role: full flow, dedupe, resume,
  interrupted, truncated, content mismatch, invalid/oversized, cross-tenant
  and unauthenticated isolation, admin retrieval); Playwright browser e2e
  (real sign-in, file picker, upload to active, duplicate prevention).
- **Verification status:** all suites green locally.
- **Deployment impact:** API + merchant-dashboard + platform-admin image
  rebuilds; RLS file 094 must be applied; no schema migration.

## SAD-006 — Stock React Router favicon on dashboard apps

- **Severity:** low (branding)
- **Status:** permanent fix implemented locally alongside IAM branch
- **Root cause (confirmed):** platform-admin and merchant-dashboard shipped
  the scaffold favicon and no explicit icon links.
- **Permanent correction:** LeMekina favicon set copied from storefront
  assets; icon link descriptors added to both roots.
- **Branch/PR:** `fix/platform-iam-provisioning` commit `bd7c47d` (should be
  evaluated for re-creation on an independent branding commit if strict
  separation is desired — see notes).

## SAD-007 — Support-tools authorization hardening (in progress)

- **Severity:** high (authorization correctness)
- **Status:** confirmed defect class; remediation in progress on
  `feat/support-tools-authorization-hardening` (separate active work)
- **Notes:** recorded here for release coordination only; authoritative
  detail belongs to that branch.

## SAD-008 — Search observability misrepresents the PostgreSQL provider

- **Severity:** medium (operator-facing misinformation; no customer-visible impact)
- **Status:** permanent correction implemented on
  `feat/postgres-search-observability` (draft PR pending)
- **Confirmed findings (code inspection evidence):**
  1. System health labeled the search dependency "Search (Elasticsearch)"
     unconditionally, even when the deployment runs the PostgreSQL provider
     and no Elasticsearch cluster exists.
  2. The search health probe used the auth-context-extended client for its
     `SELECT 1`, coupling liveness to request-scoped infrastructure it does
     not depend on.
  3. Catalog and fitment writes enqueued search projection events in
     PostgreSQL mode even though no consumer exists; drained rows were
     marked complete through adapter no-ops, misrepresenting projection
     work that never happened.
  4. The projection sync scheduler and drain path had no provider guard, so
     existing queue rows could be silently discarded in PostgreSQL mode.
  5. Governed reindex and index drop endpoints accepted mutations in
     PostgreSQL mode and recorded audit entries implying physical index
     lifecycle work that never occurred; the admin UI exposed the same
     controls.
- **Permanent correction:** provider-aware health labels and warnings; a
  bounded connectivity probe limited to `SELECT 1` on the raw connectivity
  client; projection enqueue skipped under the PostgreSQL provider;
  scheduler disabled and drain refused in PostgreSQL mode with existing
  queue rows preserved for a separately reviewed reconciliation procedure;
  reindex and drop rejected server-side with explanatory conflicts and
  hidden in the admin UI; Elasticsearch activation documented as requiring
  the governed full reindex with concurrent-write capture semantics.
- **Regression coverage:** `e2e/search-postgres.e2e.spec.ts` observability
  posture tests (provider reporting, lifecycle rejection, synonym
  preservation, enqueue provider behavior, bounded probe, health wiring)
  plus unit coverage for the sync service provider guard, scheduler
  disablement, reindex queue supersession window, and provider-aware health
  labels.
- **Deployment impact:** api and platform-admin images; no database
  migrations or RLS changes.

## SAD-009 — Stock hint diverges from operational inventory truth

- **Severity:** high (marketplace correctness: misleading availability, blocked purchases)
- **Status:** permanent correction in progress on `fix/inventory-availability-consistency`
- **Reproduction evidence:** product creation accepted stock hint 20; product
  detail displayed "20 in stock"; the same variant showed untracked in merchant
  inventory until explicit initialization; cart validation computed zero
  sellable inventory and blocked checkout for the same item.
- **Root cause (confirmed):** the interim creation experience wrote a stock
  hint into `Variant.attributes` that was never connected to operational
  inventory. Storefront and merchant surfaces presented the hint as
  availability while cart and checkout enforced operational InventoryItem
  state, producing contradictory truths in both directions (hint without
  tracking advertised unsellable stock; tracked inventory without a hint was
  invisible to product pages).
- **Temporary remediation:** merchants explicitly initialize inventory per
  variant through the inventory management surface; no data migration.
- **Permanent correction:** operational InventoryItem is the single
  authoritative source of sellable availability across merchant catalog,
  storefront listings, product pages, cart and checkout. Opening stock at
  creation initializes inventory exactly once through the inventory domain
  (requires act:inventory); legacy hints become inert without silent
  migration; untracked variants are never purchasable; zero stock is
  represented consistently.
- **Regression coverage:** `e2e/inventory-availability.e2e.spec.ts` (13 tests:
  conflicting legacy hints, tracked/untracked projection, public read parity,
  opening-stock initialization exactly once, explicit zero, permission gating,
  legacy payload inertness, concurrent reservation race, release restoration,
  adjustment projection) plus updated catalog boundary and contract
  conformance suites.
- **Deployment impact:** api, merchant-dashboard, storefront images; one Prisma
  migration (`inventory_opening_reason_code`); one RLS file
  (`096-variant-availability-projection.sql`).

## SAD-010 — Platform reference data management absent (vehicles and categories)

- **Severity:** high (staging acceptance blocked for fitment and classification)
- **Status:** permanent correction implemented on
  `feat/platform-reference-management` (draft PR open); reference-data
  provisioning itself requires separate approval per the acquisition strategy
- **Reproduction evidence:** merchant vehicle fitment declaration returned
  "No shared vehicle definition matches"; product classification showed
  "This product is not classified" with no assignable categories; the platform
  administrator holds view/act fitment-reference permissions but no management
  surface exists in the admin navigation.
- **Root cause (confirmed):** vehicle and taxonomy backend APIs exist but
  (1) no platform-admin UI consumes them, (2) fresh production databases
  provision zero reference data, (3) the platform-owned taxonomy creation path
  is unreachable because tenant-context resolution throws before the platform
  ownership branch executes (dead code), and (4) no merchant request channel
  or bulk import exists.
- **Temporary remediation:** none on staging; reference values must not be
  invented or seed-copied. A curated minimal provisioning artifact requires
  separate approval.
- **Permanent correction:** planned in the platform reference management
  workstream (admin UI, governance path repair, honest merchant empty states,
  provisioning strategy).

## SAD-011 — Merchant classification empty state misrepresents system state

- **Severity:** low (honesty/UX correctness)
- **Status:** permanent correction implemented on
  `feat/platform-reference-management` alongside SAD-010
- **Reproduction evidence:** with zero categories existing in the system, the
  merchant classification surface renders "Every visible category is already
  assigned", implying completed work rather than absent reference data.
- **Root cause (confirmed):** the empty-state copy keys on the assignable
  subset being empty without distinguishing "no categories exist", "no
  matching category", "all assigned", and request failure.
- **Permanent correction:** honest empty states distinguishing all four
  conditions, planned in the platform reference management workstream.

## SAD-012 — Delivery confirmation unreachable on delivered shipments

- **Severity:** high (delivery completion evidence cannot be recorded through
  the merchant UI; the immutable confirmation the delivery lifecycle depends
  on is dead code exactly when it becomes required)
- **Status:** permanent fix implemented, PR open, not yet merged/released
- **Reproduction evidence:** merchant fulfillment detail, shipment in
  `out_for_delivery`: transition it to `delivered`. The shipment actions row
  disappears entirely, so "Record delivery confirmation" is never rendered.
  Confirmed by real Chromium acceptance coverage
  (`e2e/merchant/fulfillment-lifecycle.spec.ts`), which timed out waiting for
  the button after a successful delivery transition.
- **Root cause (confirmed):** the shipment actions container was conditional
  on `transitions.length > 0 || !isFinal`. `delivered` is a final state with
  no further transitions, so the container unmounted at the precise moment
  the delivery-confirmation action (nested inside it) became applicable.
- **Permanent correction:** the container visibility now also accounts for a
  delivered shipment lacking confirmation (`canRecordDelivery`), so the
  action remains reachable until the immutable confirmation is recorded.
- **Branch/PR:** `feat/merchant-fulfillment-ui`, PR #148 (draft).
- **Regression coverage:** the lifecycle browser spec drives preparation,
  dispatch, carrier progression, tracking, delivery, confirmation, and
  completion end to end; it fails without this correction.

## SAD-013 — Fulfillment preparation blind to remaining fulfillable quantities

- **Severity:** medium (server-side composition validation prevents actual
  over-fulfillment, but every repeat preparation defaults to impossible
  quantities and fails only after a server round trip; duplicate creation is
  invited rather than prevented)
- **Status:** permanent fix implemented, PR open, not yet merged/released
- **Reproduction evidence:** prepare a partial fulfillment for part of an
  order line, then reopen preparation. The composition defaults each line to
  its full ordered quantity and clamps input to the ordered quantity, as if
  nothing were committed. The order detail renders no list of existing
  fulfillments and no per-line fulfilled quantities, so the merchant cannot
  see what remains without leaving the screen.
- **Root cause (confirmed):** the tenant order detail projection exposed no
  fulfillment composition facts, so the UI had nothing authoritative to bind
  to; the creation dialog clamped to ordered quantities as the only
  available bound.
- **Permanent correction:** the order detail projection now reports per-line
  `fulfilledQuantity` committed to non-cancelled fulfillments plus the
  order-scoped fulfillment list, derived from the same composition invariant
  the backend enforces; the UI defaults composition to remaining quantities,
  rejects over-commitment client-side, hides preparation when nothing
  remains, and renders fulfillment rows with direct navigation plus
  actionable empty states. Cancelled fulfillments release quantities back
  into the remainder.
- **Branch/PR:** `feat/merchant-fulfillment-ui`, PR #148 (draft).
- **Regression coverage:** projection assertions in
  `apps/api/e2e/fulfillment-delivery.e2e.spec.ts` (committed and
  cancellation-compensated remainders) and
  `apps/api/e2e/tenant-orders.e2e.spec.ts`; browser coverage of
  over-commitment rejection, partial composition, and terminal remainder
  exhaustion in `e2e/merchant/fulfillment-lifecycle.spec.ts`.

---

### Notes and decisions

- **Same-origin filesystem upload URLs:** evaluated and deliberately NOT
  changed. Staging evidence shows the cross-origin posture working correctly
  (CORS preflight 204, binary transfer 200, completion 201). The filesystem
  adapter's absolute-URL contract mirrors the S3 presigned posture, keeps
  SSR/proxy behavior unchanged, and avoids consumer churn. Revisit only if a
  future deployment topology cannot resolve the API hostname from browsers.
- **Upload-token expiry ≠ abandonment:** the 15-minute intent TTL bounds the
  signed URL only. Document abandonment uses configurable retention
  (initially 24 hours) so slow or interrupted legitimate uploads are never
  reaped prematurely.
- **`MEDIA_STORAGE_PROVIDER`:** now the explicit adapter selector;
  `MEDIA_S3_BUCKET` presence remains only a legacy fallback when the provider
  is unset, preserving existing S3 deployment compatibility.
