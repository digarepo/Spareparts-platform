# Functional readiness inventory — Iteration 06

Factual inventory of the commercial transaction surface, prepared for the
next engineering program (functional marketplace completion). Compiled
from the repository at `lemekina/design-program` HEAD; classifications
reflect code and tests that exist today, not intent.

Status legend: **Verified** (implemented and tested), **Gaps**
(implemented with gaps), **Partial** (partially implemented),
**Simulated**, **Missing**, **Decision required**.

| # | Domain | Status | What exists | Gaps / decisions |
|---|--------|--------|-------------|------------------|
| 1 | Product discovery and search | Verified | `modules/search` (postgres + elasticsearch adapters behind `SEARCH_ADAPTER`), `/search` + `/search/products` endpoints, visibility contexts, relevance governance + reindex flow (`search-admin`), `SearchAuditLog`, storefront `search.tsx` | Provider is config-driven; index builds only on confirmed reindex |
| 2 | Vehicle selection and fitment | Verified | `modules/fitment` (534-line service), `Vehicle`, `PartNumber`, `FitmentEdge`, `CustomerVehicle` models, `customer-vehicles.controller`, `fitment-admin.controller` | Search–fitment joining intelligence is the next iteration's scope |
| 3 | Product information and pricing | Verified | `catalog` + `tenant-catalog` (media pipeline, `MediaAsset`, `ProductMedia`), VAT-inclusive/exclusive treatment in `order-totals.ts`, storefront `product.tsx`/`category.tsx` | none blocking |
| 4 | Shopping cart | Verified | `modules/carts` + `orders/services/cart.service.ts`, `Cart`/`CartItem`/`CartStatus`, `GuestSession` + `GuestConversionAudit`, storefront `cart.tsx` | none blocking |
| 5 | Checkout | Verified | `modules/checkout` (controller/service/guards + integration specs), quote authority `order-totals.ts`, storefront checkout + success/failure routes, Ethiopian phone canonicalization | none blocking |
| 6 | Delivery selection and pricing | Partial | `shippingAmount` in quote/order contracts; flat configured charge with free-subtotal threshold (`computeOrderTotals`); shipping address on order; `Shipment`/carrier custody in fulfillment | No delivery-method selection at checkout (pickup vs courier vs third-party); seller "arranges delivery" per copy; decision required on delivery model before pricing expands |
| 7 | Payment initiation and verification | Verified | `modules/payments` with provider registry: Chapa (real HTTP, `verifyPayment`), Telebirr, sandbox, disabled; `Payment`, `PaymentAttempt`, `PaymentSession(+Order/Split)`, `PaymentEscrowControl` | Escrow is fund control only, not settlement |
| 8 | Payment callbacks and reconciliation | Verified | `payments-webhook.controller` (signed), `payment-reconciliation.service` (604 lines) + scheduler, `PaymentProviderEvent`, `PaymentCoverageProjection`, `payments-admin` read-only observability with digests | none blocking |
| 9 | Inventory reservation and release | Verified | `inventory/services/commands/reservation.service.ts` (domain delegation + atomic audit), `InventoryReservation`/`InventoryAllocation`, `order-reservation-expiry.scheduler`, stock movements | none blocking |
| 10 | Merchant order confirmation | Verified | `OrderConfirmationDecision`, `TenantConfirmationPreferences`, `TenantOperatingHours`, order-event inbox writer + fan-out, per-staff "New" via `MerchantOrderView`, confirmation-policy guards | none blocking |
| 11 | Fulfillment | Verified | `modules/fulfillment` (fulfillments, items, shipments, tracking, status histories, over-allocation guard), e2e coverage | none blocking |
| 12 | Pickup and delivery evidence | Verified | `DeliveryConfirmation`, `BuyerReceiptConfirmation`, `receipt-confirmation.service`, shipment dispositions, tracking events | none blocking |
| 13 | Merchant settlement | Partial | Dashboard revenue unions provider settlements + cash collections (`tenant-dashboard.service`); `PaymentEscrowControl` exists but is explicitly "not settlement" | No settlement ledger, payout records, or merchant payable computation; business decisions required on payout cadence/method |
| 14 | Commissions and grace-period support | Missing | `order-totals.ts` documents commission as an out-of-scope business-policy decision | No commission model/table anywhere; decision required on rate structure and grace-period semantics |
| 15 | Cancellation | Verified | `cancelOrder` with status guard + `OrderStatusHistory`, releases reservations atomically (`cancelOrderAndReleaseReservations`), governed destructive action in UI | none blocking |
| 16 | Returns | Partial | `ShipmentItemReturn`, `recordShipmentReturn` (failed-shipment returns with restock/write-off dispositions and cumulative caps), return e2e coverage | No customer-initiated return request flow, return windows, or return-policy surface |
| 17 | Refunds | Partial | `refunded` payment status modeled in `payment-intent.ts` (`succeeded→refunded` transition allowed), coverage projection counts refunds | No refund initiation endpoint, provider refund call, refund-to-return linkage, or ledger entry |
| 18 | Dispute management | Missing | none | No dispute model, case workflow, or evidence capture; decision required on dispute scope (delivery vs payment vs authenticity) |
| 19 | Fraud and platform circumvention | Partial | Rate limiting (incl. staff-assist lanes), `TenantGovernanceFlag`, `TenantGovernanceEvent`, governed staff actions, audit trails, off-platform-contact exposure is a catalog/display concern only | No dedicated fraud signals, circumvention detection, or enforcement workflow |
| 20 | Merchant credibility and product authenticity | Partial | `TenantComplianceDocument`, verification status + badges, governance flags, brand/logo identity | No ratings/reviews, credibility scoring, or authenticity attestation workflow |
| 21 | Customer and merchant notifications | Verified | `merchant-notifications` (entries, preferences, push subscriptions), `NotificationEvent`, order-event delivery channels (inbox/web push/SMS) with heartbeat + metrics, storefront `notifications.tsx` | none blocking |
| 22 | Administrative intervention and auditability | Verified | `audit-admin`, `tenant-audit`, `staff-admin`, `roles-admin`, `policies-admin`, `PlatformAuditEvent`, `OrderTransitionAudit`, `CatalogMutationAudit`, governed staff-assist matrix | none blocking |

## Dependency notes

- Settlement (13) and commissions (14) depend on payment reconciliation
  truth (8) — verified — plus business decisions on payout mechanics.
- Refunds (17) depend on payment provider capabilities for the chosen
  Ethiopian providers (Chapa/Telebirr refund APIs need research) and on
  the returns flow (16) for goods-linked refunds.
- Disputes (18) draw on delivery evidence (12) and auditability (22) —
  both verified — plus a new case model.
- Fraud (19) builds on existing governance flags and rate limits.

## Recommended implementation sequence

1. Cart/checkout pricing correctness hardening (5, 6) — delivery-model
   decision unblocks delivery selection/pricing.
2. Payment integration depth + reconciliation (7, 8).
3. Reservation/order confirmation polish (9, 10).
4. Delivery execution: pickup, merchant delivery, third-party (6, 11, 12).
5. Settlement + commission accounting (13, 14) — after payment truth.
6. Returns, refunds, disputes (16, 17, 18).
7. Fraud prevention and merchant accountability (19, 20).
8. Fitment/discovery/search intelligence (1, 2) and garage-pilot
   readiness.
