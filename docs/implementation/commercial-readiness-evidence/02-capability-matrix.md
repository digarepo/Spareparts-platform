# Capability matrix — 22 commercial domains, reconciled

Evidence extracted from `lemekina/design-program` @ `8aa65b4`.
This matrix distinguishes *code existence* from *demonstrated operation*.
Nothing here is classified as commercially operational on the strength of
a service, schema, adapter or automated test alone.

Dimension key:

1. **DB** — database schema exists
2. **SVC** — backend service implemented
3. **API** — API endpoint exposed
4. **UI** — UI implemented and connected to the real endpoints
5. **E2E** — end-to-end workflow covered by automated tests
6. **PRV** — external provider integration implemented
7. **PSB** — external provider sandbox transaction demonstrated
8. **PLV** — live provider transaction demonstrated
9. **STG** — available in the currently deployed staging environment
10. **PRD** — production operational readiness established

Values: **V** verified · **U** unverified · **M** missing · **—** not applicable.

## Important staging and production qualifiers (read first)

- Staging acceptance evidence exists for release `fa7a692` on the desktop
  staging lab with `PAYMENT_PROVIDER_DRIVER=disabled`, synthetic data and
  sandbox credentials only (`deploy/STAGING-SETUP.md`,
  `deploy/STAGING-ACCEPTANCE-DEFECTS.md`). No document establishes that the
  staging environment is *currently* deployed at the iteration-06 commit,
  and the environment cannot be inspected from this workspace. Every STG
  cell is therefore **U** unless evidence ties the capability to that
  acceptance run — and even then it is U for currency.
- Release 1 publication evidence (`docs/deployment/release-1-publication-evidence.md`)
  covers commit `e28f5c4` (scan-clean digests, 1090/1090 tests, provisioning
  rehearsals) but explicitly "requires the documented manual
  migration-approval path" and is "not a production deployment
  authorization." No production deployment is recorded. Every PRD cell is
  **M** or **U** accordingly.

## Matrix

| # | Domain | DB | SVC | API | UI | E2E | PRV | PSB | PLV | STG | PRD |
|---|--------|----|-----|-----|----|-----|-----|-----|-----|-----|-----|
| 1 | Product discovery and search | V | V | V | V | V | V | — | — | U | M |
| 2 | Vehicle selection and fitment | V | V | V | V | V | — | — | — | U | M |
| 3 | Product information and pricing | V | V | V | V | V | — | — | — | U | M |
| 4 | Shopping cart | V | V | V | V | V | — | — | — | U | M |
| 5 | Checkout | V | V | V | V | V | — | — | — | U | M |
| 6 | Delivery selection and pricing | V | V | V | M | U | — | — | — | U | M |
| 7 | Payment initiation and verification | V | V | V | V | V | V | M | M | M | M |
| 8 | Payment callbacks and reconciliation | V | V | V | V | V | V | M | M | M | M |
| 9 | Inventory reservation and release | V | V | V | V | V | — | — | — | U | M |
| 10 | Merchant order confirmation | V | V | V | V | V | — | — | — | U | M |
| 11 | Fulfillment | V | V | V | V | V | — | — | — | U | M |
| 12 | Pickup and delivery evidence | V | V | V | V | V | — | — | — | U | M |
| 13 | Merchant settlement | M | M | M | M | M | — | — | — | M | M |
| 14 | Commissions and grace period | M | M | M | M | M | — | — | — | M | M |
| 15 | Cancellation | V | V | V | V | V | — | — | — | U | M |
| 16 | Returns | V | V | V | V | V | — | — | — | U | M |
| 17 | Refunds | U | M | M | M | M | M | M | M | M | M |
| 18 | Dispute management | M | M | M | M | M | — | — | — | M | M |
| 19 | Fraud and platform circumvention | U | U | M | M | U | — | — | — | U | M |
| 20 | Merchant credibility and authenticity | V | V | V | V | V | — | — | — | U | M |
| 21 | Customer and merchant notifications | V | V | V | V | V | U | U | M | U | M |
| 22 | Administrative intervention and audit | V | V | V | V | V | — | — | — | U | M |

## Per-domain reconciliation notes

**1. Search.** Postgres + Elasticsearch adapters implemented behind
`SEARCH_ADAPTER`; storefront search UI connected; relevance governance with
audit. Elasticsearch is infrastructure, not a transactional provider —
PRV=V means the external engine integration is implemented; PSB/PLV are
not applicable in the payment sense. Staging acceptance ran with
`SEARCH_PROVIDER=postgres`.

**6. Delivery selection and pricing.** Schema holds `shippingAmount` and
address snapshots; `computeOrderTotals` prices delivery as a flat configured
charge with a free-subtotal threshold. **There is no delivery-method
selection in checkout**: the shipping form collects address + notes only;
order copy says the seller arranges delivery. UI=M and E2E=U reflect that
the *selection workflow* does not exist, not that pricing math is broken.

**7–8. Payments.** Adapters for Chapa and Telebirr are implemented (see
document 04 for the full audit) and the storefront payment flow is wired
end to end in code. **No sandbox or live transaction has ever been
demonstrated for Chapa; Telebirr reached connectivity-level smoke only
(token + signed query roundtrip), never a payment.** The staging acceptance
ran with payments disabled. Therefore PSB=M, PLV=M, STG=M, PRD=M even
though DB/SVC/API/UI/E2E are verified in automated environments with the
sandbox/fake adapters.

**9. Reservations.** Reservation is a DB-level atomic operation inside the
conversion transaction — no external provider. Verified.

**12. Delivery evidence.** `DeliveryConfirmation`, `BuyerReceiptConfirmation`,
shipment dispositions and tracking events exist with tenant/customer
endpoints and e2e coverage. Pickup-specific flows exist as in-store pickup
fulfillment completion consuming stock.

**13. Settlement.** Deliberately absent: `PaymentEscrowControl` is fund
control and its documentation states escrow is "not settlement." The
merchant dashboard *reads* settled-evidence revenue, but no settlement
ledger, payout computation or payout execution exists anywhere. All M.

**14. Commissions.** `order-totals.ts` explicitly documents commission as
an out-of-scope business-policy decision. Nothing exists. All M.

**16. Returns.** `ShipmentItemReturn` + `recordShipmentReturn` handle
returns *of failed shipments* with restock/write-off dispositions and
cumulative caps, verified in e2e. The customer-initiated return-request
workflow (return windows, eligibility, return-to-refund linkage) does not
exist — that gap is why this is not "implemented and verified" overall,
but the implemented slice is genuinely tested.

**17. Refunds.** `refunded` exists as a payment status value and in the
coverage projection, and escrow has a `return` operation (fund-control
reversal, not a customer refund). No refund initiation endpoint, no
provider refund API call, no refund ledger. DB=U reflects that payment
tables can represent the state but no dedicated refund records exist.

**18. Disputes.** Nothing exists. The returns/refunds blueprint
(380-domain-al) is aspirational architecture only.

**19. Fraud/circumvention.** Building blocks exist: rate limiting,
governance flags/events, step-up authentication, audit trails. No fraud
detection, circumvention signals or enforcement workflow. SVC=U because
the governance-flag machinery is generic, not fraud-specific.

**20. Credibility/authenticity.** `TenantComplianceDocument`, verification
statuses/badges and the merchant-verification UI exist and are tested.
No ratings, reviews, scoring or authenticity attestations — those are
missing scope, but the compliance-verification slice is real.

**21. Notifications.** Inbox/web-push/SMS channels implemented with
heartbeat + delivery metrics; e2e coverage exists. Web push requires
operator-generated VAPID keys; real-device delivery is documented as
unverified (`docs/deployment/web-push-notifications.md` checklist). SMS
has only the controlled fake adapter in the pilot configuration — hence
PRV=U, PSB=U: integrations are implemented in shape but no real provider
delivery is demonstrated.

**22. Admin intervention/audit.** Most thoroughly evidenced domain:
platform audit events, staff-governance matrix, tenant audit, order
transition audit, catalog mutation audit, payments observability — all
with restricted-role e2e coverage.

## Reading guidance for the external reviewer

- A row full of V in columns 1–5 means the capability exists and is
  automatically tested **in the repository's own environments**. It says
  nothing about real-world operation.
- No domain is commercially operational end-to-end today: the strongest
  rows stop at STG=U because the staging deployment's currency cannot be
  verified from evidence, and all rows are PRD=M.
- The payment rows are the sharpest illustration of the schema/service
  fallacy this matrix exists to prevent: maximum implementation depth,
  zero demonstrated transactions.
