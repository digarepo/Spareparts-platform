# Staging acceptance defect register

Production-shaped acceptance evidence (release fa7a692, `SEARCH_PROVIDER=postgres`,
`PAYMENT_PROVIDER_DRIVER=disabled`, `MEDIA_STORAGE_PROVIDER=filesystem`, restricted
runtime role). Entries are ordered by severity. Status legend: OPEN (no fix),
IN REVIEW (fix proposed on a branch), RESOLVED (merged fix verified).

## Register

### ACC-001 — Product images blocked by storefront CSP — IN REVIEW

**Severity:** release blocker (customer-visible). **Branch:** `fix/product-media-same-origin`.

Symptom: product detail page reports all images with alt text but none render.
Browser evidence: `img-src 'self' data: blob: http://localhost:*` violation —
media URLs were absolute cross-origin (`https://staging-api.lemekina.et/...`)
while the production CSP permits same-origin only.

Root cause: filesystem storage `readUrl` generated absolute URLs from
`API_PUBLIC_URL`; the production CSP never included the API origin, and the
localhost allowance was a development leftover that never applied in production.

Correction: same-origin proxy-relative `/api/catalog/media-files/...` URLs
(proxy strips the prefix on every surface), dev/prod CSP separation, explicit
`MEDIA_TRUSTED_ORIGINS` support for future S3/CDN serving. Object keys
unchanged — no re-uploads, no migration. Regression evidence: API boundary
suite extended (same-origin URL shape, anonymous byte serving, pending/deleted
never served), storefront CSP unit suite, real-browser Playwright test asserting
same-origin URLs, decoded pixels (naturalWidth/naturalHeight) and zero CSP
violations.

Privacy verification: compliance evidence is stored in
`tenant_compliance_documents` (separate table, authorized streaming endpoint)
and can never become visible through the public media route, which resolves
`media_assets` rows only, active status only.

### ACC-002 — No fulfillment initiation path in the merchant UI — IN REVIEW

Fix on `fix/staging-acceptance-order-lifecycle`: merchant order detail gains a
"Prepare fulfillment" action for confirmed/in-progress orders under
`act:fulfillment`, with method selection and per-line composition defaulting to
full ordered quantities. Server-side composition validation remains the
authority; success links directly to the fulfillment detail for picking,
packing, and dispatch.

**Severity:** release blocker (orders cannot progress operationally).

Evidence: merchant order detail shows Status Confirmed / Payment Not Recorded /
Fulfillment Not Started with an empty fulfillment list and no preparation action.
The backend is complete and correct: `POST /fulfillments` exists, requires
`act:fulfillment` (provisioned to tenant owner/admin/operations in
`packages/db/ops/tenant-staff-roles.sql`), accepts `orderId`, `method`
(default `carrier_delivery`) and per-line composition, requires no payment
record (COD-safe), needs no worker, and the architecture blueprint explicitly
forbids implicit fulfillment creation. The merchant dashboard ships transition,
shipment, tracking and delivery mutations but **no create-fulfillment mutation
at all** — the workflow is impossible through the deployed application. Order
line ids needed for composition are already rendered by the order detail page,
so the UI gap is self-contained. No RLS, permission or payment precondition
blocks creation.

### ACC-003 — Order item count persists zero — IN REVIEW

Fix on `fix/staging-acceptance-order-lifecycle`: `totalItems` is written in the
order-creation transaction as the sum of line quantities. Regression coverage
in `order-inventory.integration.spec.ts`. Existing rows from before the fix
still show zero — a non-destructive backfill is possible after backup but was
not applied automatically.

**Severity:** high (merchant operational misinformation).

Evidence: order summary shows `Items: 0` while the lines table correctly lists
one product, quantity 1. Root cause: `Order.total_items` is a persisted
denormalized column defaulting to 0 that no code path ever writes — exactly one
reader (`mapTenantOrderSummary`) and zero writers exist in the API. Independent
of the RLS aggregation defect (PR #136): no count/aggregate/groupBy is involved.
Fix direction: write `totalItems` in the same transaction that creates order
items, or compute from lines at read time.

### ACC-004 — Order total arithmetic defects — IN REVIEW

**Severity:** release blocker (financial correctness). **Branch:** `fix/checkout-financial-authority`.

Original decomposition of the acceptance order: ETB 1,250.00 (subtotal) +
ETB 163.04 (VAT component) + ETB 50.00 (flat shipping) = ETB 1,463.04 —
an overcharge of 163.04 under the inclusive model the storefront sells under.

Observed defects:

1. **VAT double-count.** `calculateOrderTotals` extracts VAT from the
   VAT-inclusive subtotal (1250/1.15\*0.15 = 163.04) and then ADDS it on top:
   `total = subtotal + tax + shipping`. Under VAT-inclusive pricing the correct
   total is 1,300.00; under VAT-exclusive pricing it would be 1,487.50. The
   computed 1,463.04 matches neither model — the customer is overcharged 163.04
   under the inclusive model the storefront sells under.
2. **VAT context is pseudo-random.** `determineVatContext` pattern-matches the
   customer ULID for substrings `business`/`company`/`corp` — random identifiers
   can accidentally match, and the default silently assumes B2C inclusive.
3. **Shipping is hardcoded.** Flat ETB 50.00 regardless of delivery method,
   address or pickup choice; free-shipping threshold 2,000; weight surcharge
   assumes 1kg per item. No merchant or platform configuration exists.
4. **No buyer consent to the final total.** Checkout displays "Taxes and
   delivery — calculated before order placement" but no step ever presents the
   computed total before the order is committed.
5. **No merchant financial breakdown.** The merchant order detail shows only
   totalAmount — no subtotal, tax, shipping or proceeds separation.

Corrections implemented:

1. **VAT inference removed.** `determineVatContext` (customer-ULID substring
   pattern-matching) is deleted. Tax treatment is explicit deployment
   configuration: `CHECKOUT_PRICE_TAX_TREATMENT` (inclusive|exclusive) and
   `CHECKOUT_VAT_RATE`, fail-closed required in production, visible in the
   operational policy catalog as deployment-managed entries
   (`checkout-tax-treatment`, `checkout-shipping`). Inclusive arithmetic is
   correct: the VAT component is extracted for display, never added twice.
   Staging fixture verified in e2e: 1,250.00 gross at 15% inclusive yields
   VAT 163.04, shipping 50.00, customer total exactly 1,300.00.
2. **Server-authoritative quotation and buyer consent.** `GET /checkout/quote`
   computes per-seller and aggregate totals server-side and returns a SHA-256
   fingerprint over cart ownership, variants, quantities, captured prices and
   the effective financial policy. The storefront checkout review step renders
   the complete payable amount before placement. Order placement requires the
   confirmed fingerprint; the server recomputes it from authoritative cart
   rows and rejects drift with 409, forcing explicit reconfirmation. The
   previous 5% price tolerance is removed — exact equality is required.
3. **Configurable shipping.** `CHECKOUT_SHIPPING_FLAT_AMOUNT` and
   `CHECKOUT_SHIPPING_FREE_THRESHOLD` (`disabled` supported) replace the
   hardcoded flat rate and the hidden 1kg-per-item weight surcharge, which is
   removed entirely. Shipping is per seller order.
4. **Financial breakdowns and snapshots.** New orders persist
   `subtotalAmount`/`taxAmount`/`shippingAmount` plus metadata snapshot fields
   `vatIncluded`, `priceTaxTreatment`, `originalVatRate` and
   `checkoutQuoteFingerprint`. Customer and merchant order detail surfaces
   render the breakdown. Historical orders expose their stored treatment
   through `extractOrderFinancialTreatment` (explicit fields, falling back to
   the legacy `vatContext.included` fact); unknown history stays unknown — no
   retrospective recalculation.
5. **Idempotency hardening.** Bulk idempotency keys are marked only after
   request validation succeeds, so quote rejection cannot strand a retry key
   as permanently PROCESSING; per-cart failure recording covers the
   already-converted conflict path.

Unresolved business decisions flagged, not invented: production tax policy,
shipping tax treatment, carrier pricing, discount interaction, cross-seller
shipping allocation, commission and settlement policy. Cancellation continues
to release inventory reservations transactionally without rewriting the
immutable financial snapshot.

### ACC-005 — Inventory outflow stage missing — IN REVIEW

Fixes on `fix/staging-acceptance-order-lifecycle` and
`feat/inventory-dispatch-outflow`: (1) stock consumption is keyed on the
physical custody transfer. Carrier quantities consume exactly once at shipment
handoff (`created` to `handed_to_carrier`), quantity-precise per shipment item
so partial shipments consume partially; a shipment failure after handoff
restores on-hand and allocated together and unwinds the consumption, making
the units re-shippable, while failure directly from creation moves nothing.
Pickup quantities consume at collection completion, the only custody transfer
event in the pickup lifecycle. Carrier fulfillment completion is guarded: all
quantities must be fully dispatched first, so allocations can never strand.
Allocation rows track quantity-precise consumption (`consumed_quantity`, new
additive migration with a bounds constraint and backfill) and every outflow
and restoration writes an auditable stock movement. (2) Checkout reservations
carry a 24-hour expiry (`ORDER_RESERVATION_HOLD_MS`, surfaced in
/policies); a production-enabled sweep cancels still-pending orders through the
guarded cancellation path and releases backing. Confirmed orders never expire.
(3) Order confirm/cancel writes are now guarded status updates, closing the
lost-update race between concurrent transitions. (4) Concurrent fulfillment
creation for the same line is serialized through the guarded reservation
conversion: exactly one preparation wins, the loser fails closed with 409.

**Severity:** high (stock integrity drifts over time).

Evidence accepted as correct at checkout/confirmation: on hand 15, reserved 1,
available 14 — checkout reservation is atomic and overselling is prevented by
the conditional UPDATE. Verified additional behavior:

- Reservation at checkout (same transaction as order creation): correct.
- Confirmation: no inventory change: correct.
- Fulfillment creation converts reserved to allocated per line: correct.
- Cancellation releases reservations transactionally: correct.
- **Dispatch, delivery and completion never consume stock**: nothing in the
  fulfillment, shipment or receipt-confirmation path decrements on-hand or
  clears allocations (confirmed by exhaustive read: only manual stock
  adjustments mutate on-hand). Allocations accumulate permanently; available
  supply shrinks monotonically; physical sales never reduce stock counts.
- **No reservation expiry exists**: checkout reservations carry no `expiresAt`
  and no sweep worker exists — an abandoned pending order holds stock forever.
- Net effect: no overselling and no double deduction anywhere, but guaranteed
  long-term underselling and permanent phantom reservations.

### ACC-006 — Search observability false degradation (postgres-only mode) — IN REVIEW (investigation complete, implementation pending approval)

False `elasticsearch_unavailable` incidents caused by a dependency-injection
timing defect in the search adapter ping plus provider-blind health framing;
PostgreSQL search itself is fully functional. Full analysis and fix design
delivered separately; awaiting implementation approval.

### ACC-007 — Playwright harness target rot — RESOLVED on `fix/product-media-same-origin`

`playwright.config.ts` referenced the nonexistent nx target
`@spareparts/api:serve`; corrected to `@spareparts/api:dev` so the real-browser
suites can boot at all.

### ACC-008 — Platform permission taxonomy missing from canonical provisioning — IN REVIEW

Discovered by the production-shaped lifecycle harness on the first truly
canonical fresh provisioning. `packages/db/ops/platform-staff-roles.sql`
grants fifteen permission codes (`act:tenants`, `act:staff`, `view:audit`,
`view:tenants`, and eleven others) whose `Permission` rows it never creates;
the provisioning join silently drops every one of those grants, so platform
staff roles are hollow on any canonically provisioned database. Tenant
lifecycle approval, staff governance, audit access, and search governance
are all impossible until the rows are inserted by some non-canonical means.
The DIGA database clearly carries such rows from historical ad hoc insertion,
which is why staging never surfaced this. Fix on
`fix/staging-acceptance-order-lifecycle`: the ops file now provisions the
complete documented taxonomy. The tenant-scoped file was verified complete.

### ACC-013 — Interactive transactions non-atomic under the RLS extension — RESOLVED on `fix/rls-transaction-atomicity` and `fix/batch-transaction-atomicity` (PRs #149, #151)

**Severity:** critical (data integrity, platform-wide).

Discovered through the ACC-005 concurrent fulfillment creation test: the race
loser left behind an orphaned empty fulfillment row even though its item
insert had failed inside what the code treats as one transaction. Root cause:
the RLS query extension re-dispatches every context-requiring operation into
its own independent wrapper transaction (a workaround for Prisma's extension
connection limitation). Operations invoked inside interactive `$transaction`
callbacks therefore never executed in the caller's transaction at all — each
statement committed individually, and mid-transaction failures could not roll
back earlier writes. All roughly forty interactive transaction call sites
were hollow: checkout order creation, inventory reservation conversion,
fulfillment lifecycle transitions, payment session handling. Guarded
conditional updates and the database composition triggers prevented the worst
invariants from breaking, which is why the defect stayed hidden; multi-row
atomicity was never actually guaranteed.

Second-order effect: ACC-009's cart row-lock serialization was also
ineffective as designed — the `FOR UPDATE` lock released when its hollow
per-operation wrapper committed instead of spanning the mutation. The
adopt-the-winner retry masked that in verification.

Fix on `fix/rls-transaction-atomicity`: the callback form of `$transaction`
is wrapped in `PrismaService` so the canonical RLS session variables are
bound transaction-locally at the start of every interactive transaction and
the whole callback executes under the bound-transaction marker. Operations
then take the extension's direct path on the real transaction client, so
commit and rollback span the full callback exactly as the code always
intended. Standalone operations keep the per-operation wrapper, which is the
correct behavior outside explicit transactions. Transaction-local
`set_config` hygiene (ACC-012) is unchanged. Regression coverage:
`transaction-atomicity.e2e.spec.ts` proves rollback on constraint violation,
rollback on callback failure, successful multi-write commit with
read-your-writes, and tenant isolation inside transactions; full suite
95 files / 843 tests green.

Batch (array) form follow-up, resolved on `fix/batch-transaction-atomicity`
(PR #151): the array form of `$transaction` could not carry the callback
binding, so each element was re-dispatched independently exactly as before.
All five affected call sites (catalog repository assignment writes,
staff-admin role assignment, profile-admin MFA enrollment/disable and
password rotation) were converted to interactive transactions. The batch
form is now prohibited repo-wide (AGENTS.md); no array-form call sites
remain.

### ACC-009 — Concurrent cart synchronization fails with unhandled unique violations — IN REVIEW

Reproduced deterministically on the production-shaped harness and the dev
environment: firing concurrent `PUT /carts/lines` requests (normal browser
behavior — rapid add-to-cart interactions, multi-tab sync, SSR rehydration
double-fires) made exactly half fail with 500. Root cause: `syncLines` did
find-then-create against the `(customer_id, tenant_id)` unique constraint
with no conflict handling; the loser of the race surfaced an unhandled
P2002. A second-order interleaving then produced phantom conflicts on
`(cart_id, catalog_variant_id)` because READ COMMITTED deletes cannot see
a concurrent transaction's uncommitted inserts. Fix on
`fix/staging-acceptance-order-lifecycle`: the write phase is now a single
RLS transaction that row-locks the customer's active carts (`FOR UPDATE`)
before mutation — serializing concurrent syncs — with a bounded retry that
adopts the winner's cart row after the first-time creation race. Verified
live: 6/6 concurrent first-time syncs and 6/6 concurrent replacement syncs
succeed, final state exactly correct (no duplicate lines).

### ACC-010 — Repeat purchases impossible after first checkout — IN REVIEW

Critical lifecycle defect: checkout converts the cart in place and the row
remains, but the blanket unique constraint on `(customer_id, tenant_id)`
had no status dimension — every subsequent cart sync for that customer at
that merchant violated the constraint and 500'd. No customer could ever
order twice from the same merchant. Every e2e fixture uses fresh guests,
which is why the suite never caught it. Verified empirically: sync after
conversion returned 500 before the fix. Fix: the constraint is now a
partial unique index on active carts only
(`carts_customer_tenant_active_unique`, migration
`20261220230000_cart_active_partial_unique`), so conversion frees the slot
while the historical row persists as the order's lineage artifact.
Verified: sync after conversion returns 200 with correct state.

### ACC-011 — Unhandled exceptions invisible in API logs — IN REVIEW

The global exception filter mapped 500s into client-safe envelopes but
never logged them server-side; every defect in this register was
diagnosable only through client behavior. Operations cannot diagnose what
the logs never record. Fix: the filter now logs unexpected exceptions at
error level with the correlation reference and stack while keeping the
response envelope client-safe. The correlation reference in the log entry
matches the envelope correlation id returned to the caller.

### ACC-012 — PostgreSQL GUC residue poisons pooled connections for cart creation and checkout — IN REVIEW

Production-only, root-caused through the production-shaped harness and
direct database evidence. Every customer cart creation failed with 500
(`invalid input syntax for type json`) once the API process had served any
inventory mutation. Mechanism, proven empirically: PostgreSQL cannot truly
unset a custom GUC — after `set_config('app.audit_metadata', ..., true)`
inside a committed transaction, the session-level value becomes the empty
string rather than NULL on that connection, permanently. Inventory
mutations set this variable in every transaction; the pooled connection is
then reused for customer traffic, where the checkout status-history
trigger evaluated `''::jsonb` because its guard tested only IS NOT NULL.
Every later cart or order insert on that connection failed. The defect
chain on DIGA: merchant initializes inventory (required setup) → pool
poisoned → all customer carts and checkouts 500. Invisible locally because
the dev server process never exercised inventory mutations before cart
writes in manual verification, and integration tests construct service
instances with fresh clients. Fix: `packages/db/rls/095` redefines both
trigger functions treating the empty state as absent (`NULLIF(..., '')`).
Verified: the exact poisoned-session insert succeeds, live API on a
poisoned pool returns 200, harness regression coverage added. Deployments
must apply the new RLS file in order.

## Release record — order lifecycle consolidation (2026-12-21, final)

Final release merge: 5938397 (includes ACC-012 lifecycle completion and the
authoritative order-status reference vocabulary correction).

Harness verdict: PRODUCTION ORDER LIFECYCLE ACCEPTANCE PASSED against the release images
on the disposable production-shaped stack (restricted runtime role, postgres search,
filesystem media, disabled payments, canonical provisioning).

Verified live in the harness:

- Canonical bootstrap, merchant registration, approval, login (ACC-008 provisioning fix).
- Quote and order totals exact: subtotal 1250.00 + delivery 50.00 = 1300.00,
  VAT extracted informationally at 163.04 rather than added (ACC-004 corrected).
- Persisted order item count correct (ACC-003 resolved).
- Merchant financial breakdown visible on the order detail (subtotal, VAT-inclusive
  portion, delivery, total).
- Fulfillment creation operational end to end through the merchant endpoint and UI
  (ACC-002 resolved).
- Inventory trajectory 15/0/0 -> 15/1/0 -> 15/0/1 -> 14/0/0: reservation at checkout,
  allocation at fulfillment creation, exactly-once consumption at completion,
  no premature release, no double deduction (ACC-005 corrected).

Open defects remaining after this release:

- ACC-001 product media: fixed and merged separately (fix/product-media-same-origin,
  same-origin media URLs + trusted-origin CSP); pending DIGA deployment.
- Reservation expiry sweep now runs server-side (no permanent holds from abandoned orders).

Deployment status: DIGA Docker daemon access is blocked (no docker group, sudo requires
password not available to the automation). Recorded as blocked pending operator action;
images publish to ghcr.io for manual or credentialed deployment.

## ACC-012 — Order lifecycle completion unreachable (corrected)

**Severity:** critical — orders could never progress beyond `confirmed` through any surface.

**Evidence:** The tenant transition endpoint (`PATCH /orders/tenant/orders/:id/status`)
was deliberately bounded to `confirmed` and `cancelled` targets only. The repository
state machine (`pending -> confirmed -> in_progress -> shipped -> completed`) existed
with guarded writes, audit evidence, and terminal states, but no API surface, UI action,
or automation could reach `in_progress`, `shipped`, or `completed`. After harness-verified
fulfillment completion the order remained `confirmed` forever. Blueprint Domain P forbids
order mutation as a side effect, so fulfillment completion correctly does not roll up
order status; the missing piece was the explicit governed transition path.

**Correction:** Extended the tenant transition contract, endpoint, service, and repository
typing to the full forward lifecycle (`in_progress`, `shipped`, `completed`, `failed` in
addition to `confirmed`/`cancelled`). The server-side state machine remains the sole
legality enforcement; illegal skips and terminal mutations fail closed with 409 and
failure-audit evidence. Merchant dashboard order detail now surfaces contextual forward
actions (Start preparation, Mark as shipped, Mark as completed) as governed dialog actions
with mandatory reasons, consistent with the confirm/cancel pattern. The acceptance harness
drives the complete lifecycle to terminal completion and verifies terminal immutability.

**Regression coverage:** `tenant-orders.e2e.spec.ts` lifecycle progression test —
skip rejection, per-step audit evidence, terminal enforcement.

## Release inputs — order lifecycle consolidation (deploy-images run 50727646135)

Source commit: 18b0e4a2f9993318e554adf7ff713915a55712f0 (dev, CI green including tests).
linux/amd64, runtime-verified by the release workflow:

```text
RELEASE_SHA=18b0e4a2f9993318e554adf7ff713915a55712f0
API_IMAGE=ghcr.io/digarepo/spareparts-api@sha256:1e7bd5ea7dd9fa76bbedbe847d18287d9d48fd7ea1c100daa3be24760179df73
STOREFRONT_IMAGE=ghcr.io/digarepo/spareparts-storefront@sha256:8c2b36a903a9ee76c94b1a3191acc78ea3dfae47c50db996b70fbedf4f504436
MERCHANT_IMAGE=ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:0ff156752f6de4d30c079d79aed763b54e6e487a1eda424f93b37da0be6ed8e9
ADMIN_IMAGE=ghcr.io/digarepo/spareparts-platform-admin@sha256:080cb7fe4fa7a4784b2b870d31a737915e6caf6c409255b898e2911125df1bd2
```

Provisioning evidence for this release: 60 Prisma migrations, 55 ordered RLS files,
plus ops provisioning files (platform/tenant role taxonomies, reference data).

## Release inputs — integrated collection release (deploy-images run 50885732004)

Source commit: 7e79a4fe2ff86094a4f13d7eb0090acfea3cf530 (dev). The application tree
is byte-identical to 002aca7, which passed all four CI gates; the only later commits
correct the release verification workflow itself (see below). This release integrates
the order-lifecycle consolidation with cash-on-delivery collection recording
(ACC-014), the multi-file upload queue, the shipment carrier lifecycle enforcement,
quote fingerprint confirmation, and the cart synchronization deadlock correction.
The production-shaped acceptance harness passes end to end at runtime-equivalent
content: quote exactness, inventory exactly-once consumption, fulfillment carrier
progression, order terminal completion, and the collection gate (premature
completion rejected, full collection recorded, idempotent replay, partial rejected,
completion after collection).

Release verification history, recorded for audit:

- run 50878832974 (SHA 586875f) failed runtime verification: the readiness storage
  probe correctly failed closed because the workflow pointed MEDIA_STORAGE_ROOT at
  a scratch path nothing creates. Root-caused and corrected to the image's canonical
  owned mountpoint /var/lib/spareparts/media; fix verified locally end to end
  (readiness 200 with postgres, redis and storage ok) before merge.
- run 50884161731 (SHA 002aca7) failed because the corrective comment lines were
  inserted inside the shell line continuation of the verification docker run
  command, terminating it early. Comments moved outside the continuation; the
  rendered step was validated with bash -n and logical-line reconstruction before
  merge.

linux/amd64, runtime-verified by the release workflow:

```text
RELEASE_SHA=7e79a4fe2ff86094a4f13d7eb0090acfea3cf530
API_IMAGE=ghcr.io/digarepo/spareparts-api@sha256:a2e44dbd88f09279c158fffb726a2741aa634e9b7259193f2abdbe24c97eb0d0
STOREFRONT_IMAGE=ghcr.io/digarepo/spareparts-storefront@sha256:fbbdd6fb3df4c4e7f9af41abcf9fb28652469424bd4620a6e38fe9d4c103dfb3
MERCHANT_IMAGE=ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:3fd45a566638ac52dfc9d7acd1dae22829838947ef1fe3a243a40d4132261638
ADMIN_IMAGE=ghcr.io/digarepo/spareparts-platform-admin@sha256:a679e5d6cd25c7396f03b09c5b2f041b642b05bc34ad6b5ed934428b2d2b6638
```

Provisioning evidence for this release: 65 Prisma migrations, 58 ordered RLS files,
plus ops provisioning files. Deployment prerequisite: the api env must carry the
explicit checkout financial policy (CHECKOUT_PRICE_TAX_TREATMENT, CHECKOUT_VAT_RATE,
CHECKOUT_SHIPPING_FLAT_AMOUNT, CHECKOUT_SHIPPING_FREE_THRESHOLD); production refuses
silent defaults. The consolidated deployment script validates this in preflight.

## Release inputs — CONSOLIDATED RELEASE, supersedes the 7e79a4f inputs above (deploy-images run 50887021791)

Source commit: be7cbc634856b89c09d7a8d47f1dfaab4e3e966b (dev). This is the deployment
authority. It contains the 7e79a4f release in full (that commit is its ancestor) plus
the merged UX functional corrections: offline connectivity states across all three
applications, honest degraded states and retry recovery on detail routes, terminal-state
continuity, permission-denied visibility, copy corrections, mobile viewport verification
for all three applications, and the production lifecycle harness corrections without
which the harness could not boot its own stack. The 7e79a4f images above predate that
merge and MUST NOT be deployed; they are recorded for audit only. dev later moved to
68f5565 with a documentation-only commit (this file), so the application tree of the
release below is byte-identical to the dev tip.

Verification evidence for this release: all four CI gates green on the exact merged
content; api integration 104/104 files; contracts/db/observability/search-infrastructure/ui
unit suites green; all three application unit suites green; browser e2e green across all
three projects including mobile viewports at 375px; production order lifecycle acceptance
PASSED end to end for the first time (registration through terminal completion with
exactly-once inventory and the COD collection gate); production media acceptance PASSED
(multi-file batch through the production-built merchant bundle, image decode, video,
compliance privacy). Mobile viewport sweeps pass on all three applications.

linux/amd64, runtime-verified by the release workflow (including ephemeral-infra
provisioning, readiness with storage probe, and Sandy Bridge native-module smoke):

```text
RELEASE_SHA=be7cbc634856b89c09d7a8d47f1dfaab4e3e966b
API_IMAGE=ghcr.io/digarepo/spareparts-api@sha256:93b875a4484f5d3c5baeb709674e71f3f8a8481ab764f33d837fbe4f877d9e5a
STOREFRONT_IMAGE=ghcr.io/digarepo/spareparts-storefront@sha256:41cc9fe224f6bbceb8a074f8e7a47ae5bbf59e0ef7d19abc63e4a0cb26d2c611
MERCHANT_IMAGE=ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:1368c4d4cfce332e3105cb5073288bbb02b537d5bbb4a5b01aa0d286b343ae1f
ADMIN_IMAGE=ghcr.io/digarepo/spareparts-platform-admin@sha256:48405cbcd7326cfee89ccbae369bc68fbb016ae650a100bd322dc5d7c64ccd8c
```

## ACC-014 — COD collection recording surface absent (open, needs product design)

(Renumbered from ACC-013 to resolve a heading collision with the interactive
transaction atomicity defect above.)

**Severity:** high for the COD operating model — cash collection at delivery cannot be
recorded anywhere.

**Evidence:** With `PAYMENT_PROVIDER_DRIVER=disabled` the order lifecycle now reaches
terminal `completed` through explicit merchant transitions, but payment coverage remains
"not recorded" permanently: the payments surface is read-only observability by design,
and no merchant endpoint or UI exists to record cash collection at delivery. Fulfillment
completion and order completion are stock/order-state evidence only. This is missing
functionality rather than a defect in existing behavior, and the correct design
(COD as a first-class payment instrument in Domain Q, collection evidence authority,
escrow inapplicability) requires product review before implementation.

**Status:** resolved on `feat/cod-collection` — cash-on-delivery collection is now a
first-class, tenant-scoped financial operation: append-only `order_payment_collections`
evidence with server-authoritative expected amounts (integer minor units), full-collection
only, idempotent recording, concurrency-safe single-active-collection enforcement, and a
completion gate that blocks COD orders from financial completion without a recorded
collection. Reversal is a governed, non-destructive correction requiring
`act:reverse-collections`, a mandatory reason, and step-up authentication; it never erases
delivery history, never restores inventory, and is distinct from a customer refund.
Collection eligibility requires the order to be fully shipped (or completed, for
post-delivery reconciliation after reversal); payment method integrity derives only from
the persisted order contract, so non-COD orders never become cash-collectible, including
when payment providers are disabled. Permissions `view:collections`, `act:collections`,
and `act:reverse-collections` are provisioned per the approved role matrix. Merchant,
customer, and platform observability interfaces are implemented and browser-verified.

## ACC-015 — E2E cross-spec fixture-ordering race — RESOLVED on `fix/test-provision-reference-data` (PR #153)

**Severity:** medium (test integrity; masked real failures and produced false ones).

**Evidence:** The fulfillment-delivery e2e suite (and likely others) depended on
lookup-table rows (`CartStatus`, `OrderStatus`, `ProductStatus`) that were only
seeded by an unrelated spec (`checkout.integration.spec.ts`) running earlier in
file order. On a freshly provisioned `test_spareparts` — exactly what CI runs —
the suite failed with `carts_status_fkey` violations whenever file scheduling or
timing shifted. The same hazard caused the intermittent `checkout-journey` and
catalog-media failures observed in full-suite runs: each passed in isolation.

**Correction:** Canonical static reference data now lives in
`packages/db/ops/reference-data.sql` (idempotent `ON CONFLICT DO NOTHING`
inserts for every FK-required status/lookup row used by cart, product, and
order flows) and is applied by `tooling/provision-test-database.mjs` during
test-database provisioning. The fulfillment spec additionally seeds its own
required statuses in `beforeAll` so it owns its fixtures outright. Suites must
never rely on Vitest file ordering for shared fixture state.

**Residual observation:** the `syncLines` concurrent-first-time-sync test in
`carts.integration.spec.ts` failed once under concurrent suite load post-fix
and passes deterministically in isolation; treat recurrence as a real
serialization signal worth investigating rather than a fixture artifact.

## ACC-016 — Failed shipment restored stock while goods remained in carrier custody — RESOLVED on `fix/shipment-failed-custody`

**Severity:** high for inventory truth — phantom physical stock and premature
reshipment authority after a failed delivery.

**Evidence:** `transitionShipment` ran `restoreFailedShipmentInventory` on every
`failed` transition after carrier handoff, immediately returning consumed units
to on-hand and allocated stock. At that point the goods are still in carrier
custody — in return transit, damaged, or permanently lost — so the row claimed
units were physically back and reshippable when they were not. Since
`reserved + allocated <= on_hand` is a hard invariant, "with the carrier" cannot
be represented as allocated: the only honest state is consumed (absent from all
buckets), identical to delivered goods. There was also no model for physical
return receipt, inspection outcome, damage writeoff, or loss declaration; a
single status collapse conflated all of them.

**Correction:** `failed` now records the transport outcome only and never
mutates inventory. Physical outcomes are recorded explicitly through
`POST /shipments/:id/returns` (tenant `act:fulfillment`) writing append-only
`shipment_item_returns` rows with per-item dispositions: `restocked` units
(physically received and inspected) return to on-hand plus allocated stock and
unwind `consumedQuantity`, making them reshippable through the existing
replacement-shipment path; `damaged` and `lost` are writeoffs that keep the
units consumed permanently. Cumulative recorded quantity per shipment item is
capped at the shipped quantity under an advisory lock, and returns on shipments
that never reached `handed_to_carrier` are rejected both in the service and in
a database insert guard. When the parent fulfillment obligation is already dead
(cancelled/completed or allocation reversed), restocked units return to plain
on-hand stock only. Fulfillment completion still requires every allocation to
be fully consumed, so restocked units must genuinely leave again via a
replacement shipment; written-off units count as permanently out of the
building.

**Coverage:** `fulfillment-delivery.e2e.spec.ts` proves failure alone restores
nothing, premature dispatch of a replacement shipment fails closed, partial
restock plus damage/loss dispositions with cumulative caps, rejection on
non-failed and never-dispatched shipments, cross-tenant denial, post-cancel
restock to plain on-hand, and the full reship-and-complete lifecycle.
