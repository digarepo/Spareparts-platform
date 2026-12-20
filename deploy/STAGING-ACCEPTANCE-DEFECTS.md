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

### ACC-002 — No fulfillment initiation path in the merchant UI — OPEN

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

### ACC-003 — Order item count persists zero — OPEN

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

### ACC-005 — Inventory outflow stage missing — OPEN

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
