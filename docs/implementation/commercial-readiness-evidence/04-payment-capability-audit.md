# Payment capability audit — Chapa and Telebirr

Evidence extracted from `lemekina/design-program` @ `8aa65b4`. No external
transactions were initiated or contacted for this audit. Secrets are never
reproduced; configuration is described by variable names and validation
rules only.

## 1. Provider architecture

`PaymentProviderRegistry` (`modules/payments/providers/payment-provider.registry.ts`)
is the explicit selection boundary:

- `PAYMENT_PROVIDER_DRIVER` chooses the default provider; default is
  `sandbox` outside production.
- `sandbox` is **fail-closed in production** (module init throws).
- `disabled` is an explicit deployment boundary: no real provider can be
  resolved even by name, even with valid credentials present.
- Customer requests may only *name* a registered provider — they cannot
  supply credentials, URLs, references, amounts, or provider truth.
- Unregistered drivers fail fast at module initialization; selected
  production-shaped drivers run `assertConfiguration()` at boot.

## 2. Chapa adapter (`chapa-payment.provider.ts`, 419 lines)

**Capabilities (declared):** hosted checkout, payment sessions, direct
payment intents, server-side verification; methods `mobile_money`, `card`,
`bank_transfer`; currency `ETB`. Webhook scheme: raw-body HMAC.

**Implemented operations:**

| Operation | Implementation truth |
|---|---|
| Hosted checkout initiation | `POST /v2/payments/hosted` on `https://api.chapa.global/v2` (overridable), bearer private key, integer minor units, min 100 cents, 20-char rejection-sampled merchant reference (~103 bits), internal ids only in metadata |
| Idempotency toward provider | deterministic SHA-256 of internal operation key in `Idempotency-Key` header |
| Client action | opaque `redirect` to the returned checkout URL; reference extracted from URL tail |
| Webhook verification | HMAC-SHA256 over **exact raw wire bytes** with the webhook secret, constant-time comparison; hex-shape validation first; reparsed JSON is never signed input |
| Webhook normalization | strict event/status consistency table; environment (`test`/`live`) must match adapter configuration or the event is rejected; canonical event vocabulary mapping |
| Server-side verification | `GET /payments/:ref/verify`; SUCCESS→success, FAILED/CANCELLED/BLOCKED→failed, else pending; response must carry amount/currency or is rejected as missing truth |
| HTTP behavior | bounded by `CHAPA_HTTP_TIMEOUT_MS` (default 10s); non-success envelopes rejected |

**Configuration (no values):** `CHAPA_PRIVATE_KEY` (prefix-validated:
`CHAPA_TEST_` in test mode, `CHAPA_LIVE_` in live mode), `CHAPA_WEBHOOK_SECRET`,
optional `CHAPA_API_BASE_URL`/`CHAPA_CALLBACK_URL` (HTTPS-only),
`CHAPA_ENVIRONMENT` (`test`/`live`; production defaults to live).
Boot fails if the selected driver is misconfigured.

**Demonstrated operation:** none. The adapter completion record states
explicitly: *"No live Chapa smoke has been performed yet"* — no test-mode
initiation, verification, or webhook roundtrip against the real API has
ever run. Additionally, **test credentials previously pasted into chat are
documented as compromised** and must be rotated before any smoke
(`phase-06-payment-provider-adapters-completion.md`).

## 3. Telebirr adapter (`telebirr.provider.ts`, 667 lines)

**Capabilities (declared):** hosted checkout, payment sessions, direct
payment intents, server-side verification; method `mobile_money` only;
currency `ETB`. Webhook scheme: payload RSA-PSS.

**Implemented operations:**

| Operation | Implementation truth |
|---|---|
| Endpoints | test gateway `developerportal.ethiotelebirr.et:38443` / production `superapp.ethiomobilemoney.et:38443`, both pinned in code |
| Fabric token | cached token acquisition with expiry tracking |
| Preorder + hosted checkout | signed preorder creation; five-field hosted-checkout signature; web paygate redirect |
| Webhook verification | RSA-PSS over flattened signing fields (canonicalization omits `sign`, `sign_type`, `header`, `refund_info`, `openType`); merchant code must match; tamper rejection tested |
| Server-side verification | signed `queryOrder` against the gateway before success applies |
| TLS | bundled intermediate CA (`telebirr-ca.ts`) plus system roots |
| Configuration validation | `TELEBIRR_FABRIC_APP_ID`, `TELEBIRR_APP_SECRET`, `TELEBIRR_MERCHANT_APP_ID`, `TELEBIRR_MERCHANT_CODE` (six-digit), `TELEBIRR_NOTIFY_URL` — HTTPS **and publicly reachable** (localhost/private-IP/.local/.internal rejected at boot) |

**Demonstrated operation (documented in
`phase-06-payment-telebirr-provider-completion.md`):**

> A local smoke check against the real Telebirr test gateway succeeded in:
> TLS verification with the bundled chain; obtaining a real fabric token;
> sending a signed `queryOrder` for a nonexistent random merchant order —
> the gateway reached order lookup and returned `60320031` (order not
> found) rather than a signature or transport error.

**No real preorder was created and no customer payment was attempted.**
A complete hosted-payment smoke still requires a public HTTPS notification
URL and a real Telebirr test payment. Open items recorded in the same
document: end-to-end test-mode checkout, tunnel/deployment wiring,
confirmation of which key pair signs test/production notifications,
provider-specific reconciliation jobs, refunds/reversals.

## 4. Cross-cutting payment behavior

**Customer-facing selection:** storefront `checkout-payment-section.tsx`
offers `cash_on_delivery` always, plus `bank_transfer`/`mobile_money` only
when `GET /payments/methods` reports them enabled by the configured
provider. Unsupported methods render as explicitly unavailable — never as
broken buttons.

**Checkout integration:** `POST /payments/sessions` after conversion;
browser sends order ids + method + idempotency key — **never amounts**;
the server derives amounts from order snapshots with deterministic
per-tenant splits (`PaymentSessionSplit`).

**Duplicate-callback protection:** `PaymentProviderEvent` inbox dedupe —
the webhook controller reports `duplicate` outcomes; reconciliation counts
and tolerates replays (`duplicate` outcome class); Redis pointer guards
webhook ordering (`payment-webhook-redis-pointer.spec.ts`); escrow release
via receipt confirmation is keyed `buyer-receipt-<confirmationId>` and
replay-safe.

**Reconciliation:** `payment-reconciliation.service` (604 lines) +
scheduler: convergent `PaymentCoverageProjection` repair, stale-row
detection, manual `POST /payments/reconciliation/run` plus coverage reads.
Provider-specific jobs for stale *processing* sessions are documented open.

**Payment expiry:** `expired` is a first-class terminal status in the
coverage model; Chapa checkout expiry evidence is recorded at initiation.
There is no platform-initiated expiry scheduler documented as complete.

**Failed/abandoned recovery:** payment failure is terminal truth for that
attempt but **never cancels the order** (e2e-verified); the customer may
start a fresh attempt/session; storefront copy states this explicitly.

**Refunds:** **not implemented.** No refund endpoint, no provider refund
operation in either adapter, no refund ledger. `refunded` exists only as
a modeled payment status (`succeeded → refunded` transition allowed in
the state machine) and in the coverage-projection counts. Escrow `return`
is fund-control reversal, explicitly not a customer refund.

**Merchant settlement:** **not implemented.** `PaymentEscrowControl` is
documented as "fund control, not settlement." No settlement ledger,
payout computation or payout execution exists. The tenant dashboard
*reads* settled evidence (provider settlements + cash collections) for
revenue display only.

## 5. Test evidence

| Suite | Scope |
|---|---|
| `chapa-payment.provider.spec.ts` | adapter unit behavior incl. signature/verification paths |
| `telebirr-payment.provider.spec.ts` | RSA-PSS validity, five-field signature, tamper rejection, query verification, mismatch rejection, duplicate replay safety, HTTP 200 acknowledgement |
| `payment-provider.registry.spec.ts` | driver selection, disabled boundary, production sandbox refusal |
| `payment-session-domain.spec.ts` | session/split domain logic |
| `payment-outcomes-summary.spec.ts` | coverage outcome counting incl. refunds |
| `payments-disabled.spec.ts` + DEP157 CI lane | disabled-mode startup, fail-closed payment operations, no payment rows |
| `payments.e2e.spec.ts` | failure terminality, order survival, retry safety |

All green in automated environments — **using the sandbox/fake harnesses
and mocked provider IO, not real provider transactions.**

## 6. Reconciliation with the Release 1 COD-only limitation

`P07-release-readiness.md`: *"Release 1 checkout is COD-only; prepayment
confirmation eligibility is input-tested but has no live payment-callback
integration to measure."* The staging acceptance ran with
`PAYMENT_PROVIDER_DRIVER=disabled` and no `CHAPA_*`/`TELEBIRR_*` variables;
the CI lane verifies that disabled mode boots and fails closed.

The audit confirms consistency: the payment subsystem is engineered to
production-shaped depth (signature verification, server-side verification,
idempotency, reconciliation, coverage projection), but **no payment has
ever moved through any provider**, the pilot deployment shape disables
online payment entirely, and COD collection (`OrderPaymentCollection`)
is the only money-capture workflow with demonstrated end-to-end evidence.

Commercial readiness therefore requires, in order: credential rotation
and test-mode smoke per provider → public-callback tunnel/deployment
wiring → end-to-end test transactions → a pilot live transaction →
refund/settlement design. None of these steps has been skipped or can be
skipped on the strength of existing code.
