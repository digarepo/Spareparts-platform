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

Fixes on `fix/staging-acceptance-order-lifecycle`: (1) stock consumption now
happens exactly once at fulfillment completion for both methods — guarded
on-hand + allocation decrement, allocation rows marked `consumedAt` (new
additive migration), auditable decrease movements; in-transit quantities stay
allocated, so shipment failure needs no compensating restoration. (2) Checkout
reservations carry a 24-hour expiry (`ORDER_RESERVATION_HOLD_MS`, surfaced in
/policies); a production-enabled sweep cancels still-pending orders through the
guarded cancellation path and releases backing. Confirmed orders never expire.
(3) Order confirm/cancel writes are now guarded status updates, closing the
lost-update race between concurrent transitions.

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

## Release record — order lifecycle consolidation (2026-12-21)

Merged to dev: 421cd09 (Merge branch 'fix/staging-acceptance-order-lifecycle' into dev).
Release pipeline: deploy-images run 50719217696 against dev.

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
