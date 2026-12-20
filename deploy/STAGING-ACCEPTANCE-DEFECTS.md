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

### ACC-004 — Order total arithmetic defects — OPEN

**Severity:** release blocker (financial correctness).

Decomposition of the acceptance order: ETB 1,250.00 (subtotal) + ETB 163.04
(VAT component) + ETB 50.00 (flat shipping) = ETB 1,463.04. Defects:

1. **VAT double-count.** `calculateOrderTotals` extracts VAT from the
   VAT-inclusive subtotal (1250/1.15*0.15 = 163.04) and then ADDS it on top:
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
