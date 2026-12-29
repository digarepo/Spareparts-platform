# Current purchase lifecycle trace

Evidence extracted from `lemekina/design-program` @ `8aa65b4` — actual code,
not intended architecture. Where intended architecture differs from
implementation, it is marked **[intended, not implemented]**.

Two parallel order-status vocabularies exist and matter for any redesign:

- **Customer guard transitions** (`order-transition.guard.ts`):
  `pending → confirmed → processing → shipped → delivered` (+ `cancelled`).
- **Tenant transitions** (`transitionTenantOrder`):
  `confirmed | in_progress | shipped | completed | failed | cancelled`.

The merchant UI drives the tenant vocabulary through
`PATCH /orders/tenant/orders/:id/status` with reason + correlation audit;
the customer-facing guard is a legacy restriction layer on the shared
order resource.

## Stage-by-stage trace

### 1. Product selection → cart

| Aspect | Evidence |
|---|---|
| Frontend | `/product`, `/category`, `/search` → `features/cart` → `cart.tsx` |
| Endpoint | cart endpoints under `modules/carts` + `orders/services/cart.service.ts` |
| DB | `Cart` (status `active`), `CartItem` with `observedUnitPrice` snapshot; `GuestSession` for anonymous possession |
| Auth | customer JWT or guest cart-session token (`x-cart-session`) |
| Idempotency | cart lines are quantities on persistent rows, not operations |
| Failure | honest empty/error states in storefront; price snapshot taken at add-time and re-validated at checkout |
| Tests | cart + guest-session integration coverage |

### 2. Cart → checkout quote

| Aspect | Evidence |
|---|---|
| Frontend | `checkout.tsx` → `checkout-page.tsx` stepper (contact, shipping, payment, review) |
| Endpoint | `GET /checkout/quote` (cart-session or customer auth) |
| Service | `computeOrderTotals` in `orders/services/order-totals.ts` — the single financial authority |
| Pricing truth | VAT-inclusive or VAT-exclusive per deployment policy; shipping = flat configured charge, zero above a free-subtotal threshold; amounts are decimal strings |
| Quote binding | `cartQuoteFingerprint(items, policy)` — the exact reviewed quote must be re-confirmed if anything changes |
| Failure | fingerprint mismatch at conversion → 409 Conflict "Checkout amounts changed. Review the updated quote and confirm it again." |
| Tests | `order-totals.spec.ts`, checkout integration specs |

**Delivery selection [intended, not implemented]:** the shipping step
collects address + delivery notes only. There is no pickup/courier/third-
party selection UI or endpoint input. Delivery pricing is flat, not
method-dependent.

### 3. Checkout conversion (cart → order + reservation)

| Aspect | Evidence |
|---|---|
| Frontend | review step → `POST /checkout` (or `POST /checkout/:cartId`) |
| Endpoint | `checkout.controller.ts` — customer or guest with cart-session token |
| Idempotency | client `idempotency-key` → deterministic `generateCheckoutKey(tenant,customer,cart,clientKey)`; `IdempotencyService` states NEW/PROCESSING/SUCCESS/FAILED; PROCESSING → "please wait" refusal; FAILED keys are re-markable; success returns the cached order |
| Service | `CheckoutService.processCheckout` → `OrderService.createOrderFromCart` → `OrderRepository.createOrderFromCart` |
| Transaction boundary | **one transaction**: cart re-validation (active, ownership) → fingerprint verification → `Order` create (`status: 'pending'`, decimal snapshots, VAT metadata) → per-line atomic `UPDATE inventory_items SET reserved_quantity += qty WHERE ... on_hand - reserved - allocated >= qty` (exactly-one-row fencing, conflict rolls back everything) → `OrderItem` rows with pricing snapshots → `OrderEvent` append inside the same transaction (DB trigger verifies transition reference, aggregate version, payload shape, actor) → cart → `converted` |
| Authorization | customer scope; RLS context applied transaction-locally (`set_config(..., true)`) — tenant attribution read from the cart row, never the client |
| Failure/recovery | insufficient sellable stock → 409 and full rollback (no order, no partial reservation); payment-method check `assertPaymentMethodAvailable` fails closed when driver=disabled and an online method is requested |
| Tests | `checkout.integration.spec.ts`, guest-checkout journey e2e |

### 4. Payment (online methods)

| Aspect | Evidence |
|---|---|
| Frontend | `payment-client.ts` → `POST /payments/sessions` with `paymentSessionKey(checkoutKey)` idempotency; hosted-checkout redirect to provider; return/cancel URLs same-origin |
| Endpoint | `POST /payments/sessions`, `POST /payments/intents`, `GET /payments/methods` |
| Amounts | **never sent by the browser** — derived server-side from order snapshots with deterministic per-tenant splits (`PaymentSessionSplit`) |
| Provider boundary | `PaymentProviderRegistry` — server-configured driver (sandbox default outside prod, production-forbidden); Chapa/Telebirr adapters; webhook controller verifies raw-body signatures before normalization; successful webhooks are only a trigger — `verifyPayment` server-side confirmation is required before financial success applies |
| Reconciliation | `payment-reconciliation.service` + scheduler converges `PaymentCoverageProjection`; duplicate notification replay safety; Redis pointer for webhook ordering |
| Escrow | `PaymentEscrowControl` — fund control with release/return endpoints; documented as "not settlement" |
| Failure | payment failure never cancels the order (e2e-verified); fresh retry allowed; copy: "Payment failure does not cancel this order" |
| **Demonstrated operation** | **none** — sandbox provider is a test harness (`instructions` client action); no Chapa transaction ever; Telebirr connectivity smoke only. See document 04 |

**Expiry/abandonment:** payment statuses include `expired`; checkout-hosted
pages expire provider-side (Chapa `checkoutExpiresAt` is recorded as
evidence). Stale-processing provider-specific reconciliation jobs are
documented as open work.

### 5. Order confirmation (merchant)

| Aspect | Evidence |
|---|---|
| Frontend | merchant `order-detail.tsx` — confirm/cancel/prepare actions with governed reason dialogs |
| Endpoint | `PATCH /orders/tenant/orders/:id/status` |
| Service | `transitionTenantOrder` — tenant-scoped, reason + actor + correlation reference mandatory |
| DB | `OrderTransitionAudit` (failure rows also written, outside the rolled-back transaction, sanitized), `OrderEvent` outbox append, `OrderConfirmationDecision` + `TenantConfirmationPreferences` + `TenantOperatingHours` (shadow-mode policy evaluation) |
| Outbox | order events fan out via `order-event-delivery` worker (lease-fenced, DB-clock after iteration-06 fixes) to merchant inbox/web-push/SMS |
| Auth | `act:orders`-class tenant permission; RLS tenant isolation; last-transition fencing |
| Tests | tenant-order integration + transition-guard coverage |

### 6. Fulfillment → shipment → delivery

| Aspect | Evidence |
|---|---|
| Frontend | merchant `fulfillment.tsx`, `fulfillment-mobile-detail.tsx` |
| Endpoints | `POST/GET /fulfillments`, `PATCH /fulfillments/:id/status`, `POST /shipments`, `PATCH /shipments/:id/status`, `POST /shipments/:id/tracking-events`, `POST /shipments/:id/delivery-confirmation` |
| Service | `FulfillmentService` — over-allocation guard ("All quantities must be handed to the carrier before the fulfillment can complete"); in-store pickup completion consumes stock; cancellation before completion never consumes |
| DB | `Fulfillment(+Item)`, `Shipment(+Item)`, `TrackingEvent`, status histories; reservations convert to allocations/consumption |
| Evidence | `DeliveryConfirmation` (carrier/delivery evidence), `BuyerReceiptConfirmation` (`POST /orders/:orderId/receipt-confirmation` — customer confirms receipt; storefront `receipt-confirmation-panel.tsx`) |
| Tests | `fulfillment-delivery.e2e.spec.ts` (14 tests incl. pickup consumption, cancellation, cross-tenant rejection) |

### 7. Money collection

| Aspect | Evidence |
|---|---|
| COD | `POST /orders/tenant/orders/:id/collection` (+ `/reverse`) — merchant records cash collection against the exact order total; `OrderPaymentCollection` states `not_required / awaiting_collection / collected` (+ reversal); **reversing never returns money** — it erases the collection evidence |
| Online | coverage projection unions provider settlements and cash collections; payment failure never cancels the order |

**Release 1 limitation (documented):** checkout is COD-only — prepayment
confirmation eligibility is input-tested but has no live payment-callback
integration measured (`P07-release-readiness.md`).

### 8. Completion → settlement → returns/refunds

| Stage | Implemented truth |
|---|---|
| Completion | tenant transition to `completed` exists in the vocabulary; terminal-order incoherence notices surface in UI |
| Settlement | **[intended, not implemented]** — no settlement ledger, payout computation or execution. Escrow release/return exists as fund control only |
| Returns | `POST /shipments/:id/returns` — returns of **failed shipments** with restock/write-off dispositions and cumulative caps. Customer-initiated return requests **[intended, not implemented]** |
| Refunds | **[intended, not implemented]** — `refunded` status modeled; no refund endpoint, provider refund call, or refund ledger |
| Disputes | **[intended, not implemented]** entirely |

## Sequence diagram — currently implemented workflow

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer (storefront)
    participant API as API (checkout/orders/payments)
    participant DB as PostgreSQL (RLS)
    participant M as Merchant (dashboard)
    participant W as Order-event worker
    participant P as Payment provider

    C->>API: POST cart lines (x-cart-session / JWT)
    API->>DB: Cart/CartItem upsert (observedUnitPrice snapshot)
    C->>API: GET /checkout/quote
    API->>DB: computeOrderTotals (VAT policy, flat shipping)
    API-->>C: quote + fingerprint
    Note over C,API: No delivery-method selection exists (flat shipping only)
    C->>API: POST /checkout (idempotency-key, quoteFingerprint)
    API->>DB: TX: validate cart + fingerprint<br/>create Order (pending) + items<br/>atomic reserved_quantity += qty<br/>append OrderEvent + convert cart
    DB-->>API: order created or full rollback (409)
    alt online payment selected
        C->>API: POST /payments/sessions (idempotency-key, no amounts)
        API->>P: provider hosted-checkout initiation
        P-->>C: redirect to hosted checkout
        Note over P: NEVER demonstrated end-to-end<br/>(no Chapa txn; Telebirr smoke = connectivity only)
        P->>API: webhook (raw-body signature verified)
        API->>P: server-side verifyPayment
        API->>DB: payment success + coverage projection<br/>escrow fund control
    else cash on delivery (Release 1 posture)
        Note over C,M: order obligation awaits merchant collection
    end
    W->>DB: lease-claimed fan-out of order events
    W->>M: merchant inbox / web push / SMS (fake adapter in pilot)
    M->>API: PATCH /orders/tenant/orders/:id/status (confirmed, reason)
    API->>DB: transition + OrderTransitionAudit + OrderEvent
    M->>API: POST /fulfillments → /shipments → tracking events
    API->>DB: reservations → allocations → consumption on completion
    M->>API: POST /shipments/:id/delivery-confirmation
    C->>API: POST /orders/:orderId/receipt-confirmation
    API->>DB: BuyerReceiptConfirmation
    alt cash on delivery
        M->>API: POST /orders/tenant/orders/:id/collection (exact amount)
        API->>DB: OrderPaymentCollection (collected)
    end
    Note over M,DB: Settlement / refunds / customer returns / disputes<br/>NOT IMPLEMENTED — intended architecture only
```

## Authorization summary

| Surface | Boundary |
|---|---|
| customer cart/checkout/orders | customer JWT or guest `x-cart-session` possession token; RLS `app.current_customer_id` |
| payments initiation | same customer possession; amounts server-derived; provider names restricted to registry |
| payment webhook | unauthenticated but raw-body signature verified per provider scheme; environment must match |
| merchant order/fulfillment | tenant-scoped `act:*` permissions; RLS tenant isolation; governed reasons + correlation refs |
| platform observability | read-only `view:payments*` tiers; no mutation surface |

## Automated evidence index

- `checkout.integration.spec.ts`, `checkout-journey.e2e.spec.ts` (guest conversion, VAT exactness)
- `payments.e2e.spec.ts` (failure terminality, retry safety)
- `fulfillment-delivery.e2e.spec.ts` (14 tests: dispositions, pickup consumption, over-allocation fencing, cross-tenant rejection)
- `order-inventory.integration.spec.ts` (reservation atomicity)
- `physical-inventory.integration.spec.ts`, idempotency integration specs
- staging acceptance register `deploy/STAGING-ACCEPTANCE-DEFECTS.md` (payments disabled posture)
