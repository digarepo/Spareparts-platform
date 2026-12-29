# Commercial decision register — C00 historical reconciliation

Bounded read-only reconciliation of historical commercial decisions, current
owner-confirmed product requirements, and actual implementation state.
Compiled from architecture blueprints, implementation completion records,
the merchant pilot brief, the staging acceptance defect register, and direct
inspection of the codebase at `lemekina/design-program` HEAD. Nothing here
implements functionality or makes business decisions.

Notation for evidence strength:

- **[decided]** — explicit historical decision with a located authoritative source
- **[owner]** — current owner-confirmed requirement (supersedes contradictory assumptions)
- **[impl]** — verified in code at inspection time
- **[absent]** — searched for, not found; no fabrication

---

## 1. Master register

| # | Decision area | Historical source | Owner instruction | Implementation today | Conflict |
|---|---|---|---|---|---|
| 1 | Multi-merchant carts | Blueprint 140 §3.3: cart may reference multiple tenants [decided] | A | Per-tenant cart rows, unioned as one logical cart [impl] | none material |
| 2 | One payment across merchants | Blueprint 170 §6.2: payments isolated per tenant; pilot brief [decided] | A | PaymentSession + immutable per-tenant splits [impl] | none material |
| 3 | Payment sessions/grouping/splits | phase-06 sessions completion record [decided] | A | Implemented with DB-enforced split invariants [impl] | none |
| 4 | Guest checkout | Blueprint 40 §4.4: "a guest is not an identity" [decided]; guest infra built later [impl] | B, C | Guest possession tokens, checkout, order access, account conversion [impl] | blueprint guest model superseded in practice |
| 5 | Guest order recovery | guest-conversion.service + order-access boundary [impl] | C | Same-browser token + email-match claim on registration; no tokenless recovery [impl] | partial gap for C |
| 6 | Reservation and expiry | operational-policies + expiry scheduler [impl] | — | 24h order hold, sweep cancels abandoned pending orders [impl] | none |
| 7 | Auto-confirmation after verified payment | confirmation-policy.md: shadow mode only, enforcement seam designed [decided] | D | Shadow decision engine; manual merchant confirmation remains the only path [impl] | D not yet implementable without enforcement milestone |
| 8 | Digital payment at pickup | Pilot brief: "Digital Pay at Pickup only for eligible opt-in stores and in-store handover" [decided] | E | Nothing implemented anywhere [absent] | missing capability |
| 9 | Merchant-enabled digital payment on delivery | No historical decision located [absent] | F | Nothing implemented [absent] | missing capability; new requirement |
| 10 | Prohibition of cash/off-platform payment | Pilot brief: "No direct cash for new orders once replacement is active. Retain legacy records." [decided] | G, I | COD is currently the ONLY working checkout payment path [impl] | direct conflict in current state, consistent in target state |
| 11 | Merchant-managed motorcycle delivery | Pilot brief: "Merchant and third-party delivery first" [decided] | H | Carrier is free-text self-declared; merchant courier representable but unstructured [impl] | partially supportable today |
| 12 | Third-party courier integrations | Same brief row [decided] | H | No courier integration exists; no carrier API surface [absent] | missing capability |
| 13 | Platform-coordinated/owned delivery | Pilot brief growth row: "defer owned delivery until merchant evidence establishes priority" [decided] | H (future expansion) | Nothing [absent] | consistent: deferred |
| 14 | Delivery pricing/coverage/ETA | Checkout financial policy: flat shipping amount + free-shipping threshold [impl] | — | Flat env-configured shipping only; no coverage areas, no ETA modeling beyond `estimatedShipAt` [impl] | missing capabilities |
| 15 | Dispatch/custody/handover/failed delivery | ACC-016 resolution + shipment returns model [decided] | — | Custody-honest lifecycle: consumption at completion/pickup, failed never restores stock, explicit return receipts [impl] | none material |
| 16 | Settlement and payout eligibility | Pilot brief: "avoid platform custody where supported"; escrow completion record [decided] | — | Escrow control states + platform-only release/return endpoints; no settlement execution, no payout ledger [impl] | large missing capability |
| 17 | Commission-free grace period | Pilot brief: "model at least a year of zero platform commission; decide grace start, fee funding, merchant payout, disputes, refund funding separately" [decided] | — | No commission model exists at all [absent] | consistent: zero commission is the de facto state |
| 18 | Partial cancellation/returns/refunds/disputes | Blueprint 380 (status: **Draft**) [decided-draft]; pilot brief defers disputes/refund funding [decided] | — | Whole-order cancellation only; shipment-level returns exist; refunds only a modeled payment status; no disputes [impl] | missing capabilities, thin normative architecture |
| 19 | Merchant accountability/circumvention | Pilot brief trust row: vetting, fraud review, appeals [decided-direction] | — | Tenant governance flags + verification states exist; no anti-circumvention enforcement or fraud detection [impl] | missing capability |
| 20 | Garage-first pilot strategy | Only trace: pilot brief interview guide mentions "mechanic purchases" and discovery row mentions "My Garage" [absent as decision] | — | Nothing pilot-strategy-shaped in implementation [absent] | no decision located; see §4 |

---

## 2. Per-decision detail

### 1. Multi-merchant carts and checkout

- **Decision:** a cart belongs to one customer context, may reference items
  from multiple tenants, and is never tenant-owned (blueprint 140 §3.3,
  status Approved).
- **Implementation:** storage is one `Cart` row per `(customerId, tenantId)`;
  `carts.service.ts` treats the logical storefront cart as the union across
  tenants and groups lines by the product's tenant on sync. This is a
  storage decomposition consistent with the blueprint — the blueprint's
  "cart" is the customer-visible logical cart, not the row.
- **Missing:** nothing material for requirement A.
- **Open questions:** none.

### 2. One checkout, one payment across merchants

- **Decision:** customer pays once; financial correctness remains per
  tenant. Blueprint 170 §6.2 mandates multi-tenant financial isolation:
  "one tenant's payment outcome must not affect another tenant;
  cross-tenant settlement is forbidden."
- **Implementation:** `POST /checkout` converts ALL active carts in one
  request, one order per tenant (`checkout.controller.ts checkoutAll`),
  with bulk-level idempotency plus per-cart idempotency keys. The
  storefront then initiates ONE payment session covering all order ids
  (`initiatePaymentSession`), which computes deterministic immutable
  per-tenant splits server-side; browser never submits amounts.
- **Conflict — partial conversion:** the per-tenant order conversions run
  as a sequential loop of independent transactions, not one atomic
  transaction. A mid-loop failure can leave some tenant orders created
  and others not. The idempotency design converges retries (per-cart keys
  replay as cached successes), so correctness is eventually consistent,
  but the customer-visible state after a partial failure is a subset of
  orders. This is an architectural fact the next program must either
  accept-with-convergence or redesign as a saga/multi-transaction unit.
- **Open business questions:** none — the owner requirement is clear.
- **Recommended treatment:** keep the per-tenant order truth; treat
  partial-conversion convergence as a designed recovery path with explicit
  customer-facing recovery UX rather than hiding it.

### 3. Payment sessions, order grouping and splits

- **Decision:** `payment_sessions` (pay-once coordination artifact),
  `payment_session_orders` (immutable links), `payment_session_splits`
  (immutable per-order/per-tenant allocations), one escrow control per
  split; DB enforces split sum == session total via deferred constraint;
  unique tenant per session prevents cross-obligation pooling
  (phase-06 completion record, migration `20261127120000`).
- **Implementation:** fully consistent with the intended model — the
  adaptation documented in the completion record IS the owner model:
  one payment, per-tenant obligations.
- **Missing:** sessions have **no expiry** — a `pending` session whose
  customer abandons hosted checkout stays pending indefinitely; there is
  no abandonment sweep, no expiry timestamp in the schema.
- **Open questions:** whether abandoned sessions should release their
  payment-session-level coupling or simply age out as evidence (technical,
  not business).
- **Recommended treatment:** extend the existing session state machine
  with expiry semantics; do not redesign the split model.

### 4. Guest checkout

- **Decision conflict located:** blueprint 40 §4.4 states "a guest is not
  an identity — no persistence, no lifecycle, no authority, no historical
  attribution." Owner requirement B/C requires guest purchases WITH
  persistence, tracking and management. **The owner instruction supersedes
  the blueprint's guest model.** In practice the implementation already
  superseded it: guests exist as synthetic possession-based customer
  contexts (`guest:<id>`).
- **Implementation:** `app.create_guest_session()` SECURITY DEFINER
  bootstrap mints possession tokens (SHA-256 hash persisted, plaintext
  shown once); `x-cart-session` header carries the token; checkout,
  payment initiation, order tracking and receipt confirmation all accept
  the guest context. `guest-conversion.service.ts` merges guest carts and
  claims guest orders (email-matched, bounded) into a verified account at
  registration, atomically, inside DB functions.
- **Blast radius control:** token resolution grants only the synthetic
  guest context, never account/tenant access; documented in
  guest-session.service.ts.
- **Open questions:** none about whether guests exist — that is settled.
  See §5 for recovery.

### 5. Guest order recovery

- **Implementation:** same-browser survival is strong — the token lives in
  `localStorage` and survives hosted-checkout redirects within the same
  browser/profile. Post-checkout continuity pre-fills account creation
  from tab-scoped session storage. Cross-browser/device recovery exists
  ONLY through registering an account with the same email and claiming
  orders (email match against the checkout contact email + possession
  token as second credential).
- **Gap for requirement C:** a guest who loses their browser storage
  (cleared data, new device, expired token) and does not register has NO
  recovery path. There is no email-OTP or link-based guest recovery. The
  guest token also has an expiry — long-lived orders outlive their
  recovery credential.
- **Open business questions:** none — C is owner-confirmed. The genuine
  open questions are technical-design: recovery credential strength
  (email OTP vs signed links) and its abuse resistance.
- **Recommended treatment:** design guest recovery as a first-class
  possession+contact verification flow; do not weaken the current
  possession boundary by making order ids alone sufficient.

### 6. Inventory reservation and expiry

- **Implementation:** checkout creates reservations with expiry
  (`DEFAULT_RESERVATION_HOLD_MS` 1h default for generic holds);
  unconfirmed orders carry `ORDER_RESERVATION_HOLD_MS` (24h) because
  merchant confirmation is a next-business-day operation; the
  `OrderReservationExpiryScheduler` sweep cancels abandoned pending
  orders through the same atomic guarded path as explicit cancellation,
  releasing stock in the same transaction; confirmation takes the order
  out of the expiry path; the guarded cancellation fails closed if a
  confirmation races the sweep.
- **Missing:** nothing for the current model. Under requirement D
  (auto-confirmation) the 24h abandonment window interacts with payment
  verification timing — a reservation could expire while a customer is
  still inside a hosted checkout flow. That interaction is undesigned.
- **Open questions:** technical: reservation lifetime vs payment-session
  lifetime alignment.

### 7. Automatic order confirmation after verified payment

- **Decision:** confirmation-policy.md — instant confirmation is a
  feature-gated eligibility decision with reason codes, starting in
  shadow mode. `ORDER_CONFIRMATION_POLICY_MODE` is off/shadow/enforced;
  enforced is deliberately not implemented in Release 1. Payment evidence
  is never inferred from redirects or client assertions — only
  authoritative verified evidence counts. Reason codes include
  `merchant_not_opted_in`, `stock_not_reliably_tracked`,
  `reservation_not_active`, `payment_required_not_verified`,
  `unresolved_exception`, `terms_not_snapshotted`,
  `evaluation_input_missing`.
- **Implementation:** shadow evaluator consumes the durable order event
  stream asynchronously (never checkout-synchronous), writes exactly one
  append-only decision row per order, verified bit-identical non-mutation
  of operational tables. `TenantConfirmationPreferences` opt-in row
  exists per tenant. Enforcement would route through the same guarded
  repository method as manual confirmation — the seam is designed.
- **Gaps for requirement D:** (a) enforcement mode unwired; (b) checkout
  does not capture terms snapshots yet — `terms_not_snapshotted` makes
  every order ineligible today; (c) payment verification currently emits
  coverage facts through a logging-only reconciliation port — nothing
  consumes them for order lifecycle; (d) the customer checkout does not
  yet require prepayment for standard prepaid orders because COD is the
  only live path.
- **Open business questions:** none — D is owner-confirmed, and the
  policy design already encodes the safeguards. Rollout-measurement
  criteria exist in the harness documentation.
- **Recommended treatment:** implement enforcement as wiring through the
  existing seam, only after terms capture and verified-payment coverage
  consumption exist; measure with the shadow harness first.

### 8. Digital payment at pickup

- **Decision:** pilot brief payments row — "Digital Pay at Pickup only
  for eligible opt-in stores and in-store handover." This is the clearest
  historical antecedent of owner requirement E and matches it (E does not
  restrict to opt-in stores — see below).
- **Implementation:** nothing. `FulfillmentMethod` is only
  `carrier_delivery | in_store_pickup`; no payment method, no tenant
  eligibility flag, no checkout integration, no pickup-payment flow
  exists anywhere in the codebase.
- **Difference between historical decision and owner instruction:** the
  brief scoped pickup payment to eligible opt-in stores; owner
  requirement E states availability for store pickup without that
  qualification. F explicitly reintroduces eligibility control for
  delivery. Whether E inherits an eligibility constraint is a product
  detail the architecture should support regardless (same mechanism as F).
- **Missing:** payment method modeling for deferred digital collection,
  tenant payment-preference settings, pickup payment verification at
  handover, completion gating for deferred digital payment.
- **Open business questions:** whether pickup payment eligibility is
  universal or opt-in (the only genuine product-level residue).

### 9. Merchant-enabled digital payment on delivery

- **Historical source:** none located. This is a new owner requirement
  with no contradictory historical decision.
- **Implementation conflict analysis:** the COD completion gate is keyed
  strictly on the persisted order contract: `cash_on_delivery` method
  requires a recorded cash collection; a non-COD method is never
  cash-gated. A future `digital_on_delivery` method would NOT conflict
  with the gate mechanically — but nothing would then gate completion on
  payment verification either, because the gate's non-COD path assumes
  prepayment coverage. The coverage projection exists and could serve as
  the completion gate input for deferred digital payment, but that wiring
  does not exist. Also missing: merchant eligibility/preference modeling
  (no tenant payment settings exist beyond the confirmation opt-in),
  a driver/handover payment-verification UX, and a partial-failure path
  (customer refuses to pay at the door).
- **Recommended treatment:** model deferred digital payment as a payment
  instrument distinct from both prepayment and cash; reuse the coverage
  projection as the completion authority; keep the cash gate untouched
  for legacy orders.

### 10. Prohibition of cash and off-platform payments

- **Decision:** pilot brief — "No direct cash for new orders once
  replacement is active. Retain legacy records." Owner G/H confirm and
  generalize: all payments platform-supported digital; cash excluded from
  NEW marketplace transactions; historical financial/COD evidence
  preserved.
- **Implementation tension:** COD is currently the ONLY functional
  checkout payment instrument (Release 1 ran with providers disabled;
  Chapa/Telebirr never transacted end-to-end). The target architecture
  must therefore invert the present operational reality: prepayment and
  deferred digital become the only methods for new orders, while the COD
  machinery (collections, reversal governance, completion gate) is
  retained frozen for legacy orders — not deleted (requirement I).
- **Circumvention enforcement:** nothing prevents a merchant and customer
  from settling off-platform today beyond the absence of a cash method —
  no detection, no policy surface. See §19.
- **Open business questions:** the transition policy for in-flight COD
  orders at cutover (operational, not architectural).

### 11–13. Delivery models

- **Merchant-managed delivery:** implementable today in an unstructured
  way — `Shipment.carrier` is a free-text opaque identity the tenant
  declares; a merchant's own motorcycle driver can be named as the
  carrier and tracking events are merchant-reported. Missing: structured
  merchant-delivery mode, driver identity, delivery proof capture
  designed for self-delivery, customer-facing ETA.
- **Third-party courier:** no integration surface exists. Blueprint 360
  models carriers as external providers whose actions are observable
  through events — an aspiration; in implementation all events are
  merchant self-reports with no carrier authentication or callback
  channel.
- **Platform-operated delivery:** explicitly deferred by the pilot brief
  growth row; owner H confirms it as future expansion. Consistent.
- **Custody:** the ACC-016 correction established honest custody:
  consumed units never reappear while in carrier custody; physical
  outcomes recorded explicitly via append-only `shipment_item_returns`
  with per-item dispositions. Inventory custody at every handover is
  represented as: reserved (pre-fulfillment) → allocated (fulfillment) →
  consumed (completion/pickup) → return-receipt dispositions
  (restocked/damaged/lost) after failure. There is no custody account
  for goods physically with a driver beyond "consumed" — acceptable for
  merchant delivery, insufficient for platform logistics later.
- **Open questions:** none business-level for H; technical-design level:
  whether merchant delivery becomes a structured fulfillment method or a
  carrier type.

### 14. Delivery pricing, coverage and ETA

- **Implementation:** shipping is a flat env-configured amount with a
  free-shipping subtotal threshold (`CHECKOUT_SHIPPING_FLAT_AMOUNT`),
  baked into the quote fingerprint. No per-merchant, per-region, or
  per-method pricing; no coverage area model at all (any address passes);
  no ETA beyond `estimatedShipAt` on the order. Delivery selection does
  not exist at checkout — there is nothing to select.
- **Missing:** everything in this area is missing; no historical decision
  constrains the design beyond the blueprint separation of concerns.
- **Open business questions:** delivery pricing authority (platform-set
  vs merchant-set vs carrier-quoted) — genuinely unresolved, never
  decided anywhere.

### 15. Settlement and payout eligibility

- **Decisions:** pilot brief — avoid platform custody where supported;
  decide payout, disputes, refund funding separately with provider and
  professional review. Blueprint 180 — escrow is fund control, never
  settlement. Escrow release is platform-only.
- **Implementation:** `PaymentEscrowControl` rows per split; buyer
  receipt confirmation triggers escrow release (idempotency key
  `buyer-receipt-<id>`); platform-only release/return endpoints exist.
  Missing: no settlement execution, no payout ledger, no payout
  eligibility rules, no merchant balance concept, no provider payout
  integration (Chapa/Telebirr payout capabilities unexplored — do not
  contact providers per constraints).
- **Open business questions:** payout timing/eligibility rules, custody
  model (platform escrow vs direct-to-merchant settlement, which the
  brief flagged for provider review), payout funding of refunds. These
  were deliberately deferred and remain genuinely unresolved business
  decisions.

### 16. Commission-free grace period

- **Decision:** at least one year of zero commission; grace start, fee
  funding decided separately with professional review.
- **Implementation:** no commission model exists — zero commission is the
  de facto state, so the grace period requires nothing until a commission
  model is designed. Missing: grace-start definition, commission schema,
  fee funding model.
- **Open business questions:** grace period start event (per-merchant
  onboarding date? platform launch date?), post-grace commission
  structure — genuinely unresolved, explicitly deferred by the brief.

### 17. Partial cancellation, returns, refunds, disputes

- **Historical:** blueprint 380 exists but is **Draft** status — thinner
  normative authority than other blueprints; the pilot brief defers
  disputes and refund funding decisions.
- **Implementation:** cancellation is whole-order only, customer-initiated
  in pending/confirmed (non-cancellable: shipped/completed/cancelled);
  tenant cancellation is whole-order. **Partial merchant cancellation of
  one order within a multi-order payment IS representable structurally**
  — orders are per-tenant obligations and payment isolation is per split —
  but no mechanics exist: cancellation does not touch payment state, no
  refund is computed or triggered, and the session's other splits are
  unaffected by design (correct per blueprint 170) yet the cancelled
  obligation's funds have no defined path. Returns are shipment-level
  physical dispositions only, not customer returns. Refunds are a modeled
  payment status with no lifecycle. No dispute entity exists anywhere.
- **Missing:** partial cancellation semantics incl. refund computation,
  customer returns (post-completion), refund execution via providers,
  dispute model, refund funding rules.
- **Open business questions:** refund funding source (escrowed funds vs
  merchant clawback), dispute adjudication authority — both deferred by
  the brief and still unresolved.

### 18. Merchant accountability and circumvention

- **Historical:** trust row of the pilot brief — vetting, authenticity,
  fraud review and appeals as direction; no detailed decision located.
- **Implementation:** tenant verification states, compliance fields and
  governance flags exist (`unresolved_exception` input in the
  confirmation policy reads tenant-level governance flags). No fraud
  detection, no circumvention detection (off-platform settlement
  signals), no penalty/appeal workflow.
- **Open business questions:** accountability enforcement posture —
  genuinely unresolved beyond direction.

### 19. Garage-first pilot strategy

- **Search outcome:** no decision located. The only traces: the pilot
  brief's interview guide asks merchants how they record "walk-in, phone
  and mechanic purchases", and the discovery row mentions a buyer-side
  "My Garage" vehicle feature. Neither constitutes a garage-first pilot
  strategy decision. **Reported as unlocatable rather than reconstructed.**
- **Open business questions:** whether a garage/mechanic-channel pilot
  strategy exists as a business decision at all — this is for the owner
  to confirm or discard.

---

## 3. COD reversal discrepancy reconciliation (directive item 5)

**The claim in the lifecycle trace (evidence doc 03, line 108):** reversal
"erases the collection evidence."

**The claim in ACC-014:** "append-only `order_payment_collections`
evidence"; reversal is "a governed, non-destructive correction"; "never
erases delivery history".

**Implementation fact** (`order.repository.ts reverseOrderCollection`):
reversal is an in-place guarded status transition on the SAME row —
`status: recorded → reversed` with `reversedAt`, `reversedByAccountId`,
`reversalReason` and `correlationId` written alongside. The row, including
the original collection facts (amount, collector, timestamps), is never
deleted or rewritten. A guarded `updateMany` on `(id, status='recorded')`
fails closed against concurrent reversal.

**Verdict:** ACC-014 is accurate; the lifecycle trace's phrasing was
wrong. What reversal actually does: the collection ceases to be ACTIVE
evidence of money held (it no longer counts toward coverage/completion),
while both the original collection event and the reversal event remain
preserved on the same row. Nothing is erased. The trace conflated "the
collection stops counting" with "the evidence is erased". The corrected
trace statement is: reversal is a governed in-place status correction
preserving the complete original record plus reversal attribution; the
reversed collection no longer satisfies the completion gate. (Note:
"append-only" in ACC-014 refers to the collection evidence model as a
whole — corrections are additive information on the row, never
deletions — not to immutable row versions; the status field does mutate.)

---

## 4. Genuinely unresolved decisions

These remain open business questions in their own right — NOT merely
unimplemented owner requirements:

1. **Settlement custody and payout model** — platform custody vs
   direct-to-merchant; payout timing/eligibility; explicitly deferred to
   provider + professional review, never decided.
2. **Refund funding** — who funds refunds when escrow is released;
   deferred, never decided.
3. **Dispute adjudication authority and process** — deferred, never
   decided.
4. **Commission structure after the grace year** — grace start event and
   post-grace rates undecided by design.
5. **Delivery pricing authority** — platform-set, merchant-set or
   carrier-quoted; no historical decision exists at all.
6. **Delivery coverage definition** — geographic service scope; never
   decided.
7. **Pickup-payment eligibility universality** — owner E states
   availability for store pickup; the historical decision scoped it to
   eligible opt-in stores. Whether E is universal or opt-in needs one
   product confirmation (the architecture should support either).
8. **Merchant accountability enforcement posture** — penalties, appeals,
   circumvention detection response; direction only, never decided.
9. **Garage-first pilot strategy** — no evidence any decision exists;
   owner confirmation needed on whether this is a live strategy.
10. **COD transition policy** — how in-flight COD orders complete after
    new-order cash prohibition activates (operational cutover decision).

## 5. Owner-confirmed requirements — NOT open questions

For clarity, per the directive: requirements A–I are settled product
direction. Their absence in implementation is missing capability, not
uncertainty. The heaviest implementation gaps behind them are, in
dependency order: terms-snapshot capture at checkout (blocks D),
verified-payment coverage consumption into order lifecycle (blocks D, F),
deferred digital payment instrument modeling (blocks E, F), guest
tokenless recovery (blocks full C), tenant payment-preference settings
(block F, possibly E), delivery method selection at checkout (blocks E,
F, H), settlement execution (blocks everything financial downstream).
