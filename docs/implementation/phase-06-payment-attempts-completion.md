# Phase 6 Payment Attempts — Completion Record

## Scope and integration state

> **Supersession note:** the payment-session/coverage/escrow continuation is
> recorded in `phase-06-payment-sessions-escrow-completion.md`. That document
> supersedes the "recommended next implementation step" below for current work.

This record covers the payment-attempt vertical slice implemented on
`feat/phase-06-payment-attempts`, cut from the integrated `dev` state at
`8117e9a`. The branch is local-only at the time of writing and has not been
merged or pushed.

The completed slice is the entry scope previously defined for payment work:
payment contracts, payment/attempt persistence, tenant-aware isolation,
customer initiation, replay-safe provider webhooks, terminal failure handling,
and storefront payment recovery. It is not yet the complete Phase 6 payment
program because payment sessions, per-tenant split orchestration, coverage
evaluation, escrow resolution, refunds, and reversals remain explicitly open.

## Delivered behavior

### Contract foundations

`packages/contracts/src/payments` now provides:

- ULID-backed internal payment, attempt, order, tenant, and provider-event identifiers;
- opaque customer/possession identifiers compatible with guest checkout;
- integer minor-unit money primitives with explicit currency;
- exact decimal-string-to-minor-unit conversion that rejects rounding or excess precision;
- closed payment and attempt lifecycle sets with explicit transition validators;
- customer payment-intent request/response schemas;
- customer-safe payment and attempt views that exclude raw provider payloads;
- provider webhook envelopes and append-only provider-event contracts.

Amounts are never client-authoritative. The API derives payment amount and
currency from the immutable server-side order snapshot.

### Persistence and isolation

`packages/db/prisma/schema.prisma` and migration
`20261126150000_add_payment_core_schema` add:

- `Payment` — one financial obligation-scoped payment meaning;
- `PaymentAttempt` — provider-facing technical attempts deduplicated by
  `(payment_id, idempotency_key)`;
- `PaymentProviderEvent` — append-only webhook/event inbox deduplicated by
  `(provider, provider_event_id)`;
- a partial unique index preventing more than one active payment for the same
  customer/order/tenant obligation;
- indexes for tenant/customer/order/provider lookup paths.

`packages/db/rls/055-payment-policies.sql` enables and forces RLS on payment
tables. Customer, tenant, and platform reads are scope-separated; financial
writes are system-mediated. Customers cannot read raw provider inbox payloads.
Payment transition and immutability protections are enforced at the database
boundary in addition to application validation.

### Domain and provider boundary

`domains/payments` defines the framework-agnostic provider port and provider
event mapping boundary. Provider references remain opaque audit artifacts and
never become internal identifiers.

The API currently uses a sandbox provider adapter that exercises the same
production-shaped boundary. Webhook authenticity is verified using an HMAC
signature over the canonical payload. The verifier fails closed when
`PAYMENT_WEBHOOK_SECRET` is absent.

### API behavior

Implemented payment endpoints include:

- `POST /payments/intents` — customer-scoped initiation for exactly one order
  obligation;
- `GET /payments/:id` — customer-visible payment lookup;
- `GET /payments/order/:orderId` — customer-visible payments for one order;
- `GET /payments/tenant/:id` — tenant-scoped payment observability;
- `POST /payments/webhook` — unauthenticated but signature-verified provider
  webhook ingestion.

Initiation behavior:

- validates customer ownership and tenant obligation scope server-side;
- rejects payment for terminal/ineligible orders;
- rejects duplicate successful or concurrent active obligations;
- supports idempotency keys in the header or contract body and rejects key
  reuse with a different payment payload fingerprint;
- persists the payment and first attempt before provider invocation;
- does not reinterpret provider persistence uncertainty as provider failure;
- records provider initiation failure as payment failure without touching the
  order.

Webhook behavior:

- verifies the provider signature before trusting business payload fields;
- stores provider events in the append-only inbox before processing;
- deduplicates replayed provider events;
- applies only explicit lifecycle transitions;
- treats unknown event types as evidence without mutating payment truth;
- treats late terminal-state events as observations rather than rewrites;
- preserves a timed-out attempt as terminal attempt history while allowing a
  later definitive provider outcome to converge the payment state.

### Order/payment integrity

Payment state does not create, cancel, complete, or otherwise rewrite orders.
The e2e coverage proves that:

- successful payment leaves order status unchanged;
- failed payment leaves order status unchanged;
- failed payment is terminal payment truth;
- a fresh payment may be initiated after terminal failure;
- a late success cannot rewrite a terminal failure;
- retry creates new payment/attempt records rather than mutating history.

### Storefront recovery

The storefront now integrates payment initiation and recovery into checkout:

- successful order commitment can initiate payment for each resulting
  per-tenant obligation;
- browser clients never send payment amounts;
- payment idempotency keys are deterministic per checkout/order attempt;
- success and failure routes query server payment state as authoritative;
- recovery copy explicitly states that payment failure does not cancel the
  order;
- retry is offered only after terminal non-success payment states;
- uncertain timeout/processing states are not blindly retried;
- a small same-browser session fallback preserves order→tenant/method context
  only when initiation fails before server payment state exists; it contains
  no provider secrets or raw payment details.

## Persistent verification coverage

Key coverage added or extended:

- `packages/contracts/src/payments/payments.contracts.spec.ts`
  - money safety, exact conversion, obligation scope, webhook envelopes, and
    lifecycle transitions;
- `apps/api/e2e/payments.e2e.spec.ts`
  - guest possession payment initiation;
  - idempotent replay;
  - conflicting idempotency reuse;
  - webhook success;
  - customer isolation;
  - terminal failure isolation from order state;
  - fresh retry after failure;
  - late-success non-rewrite;
  - timeout evidence and later definitive reconciliation;
- `apps/storefront/app/lib/payment/payment-recovery.spec.ts`
  - retry eligibility;
  - uncertain-timeout protection;
  - customer-safe copy that never implies order cancellation.

## Verification results

Latest full verification on this branch:

```sh
TEST_DATABASE_URL='postgresql://test_spareparts:test_spareparts@localhost:5544/test_spareparts' \
DATABASE_URL='postgresql://spareparts:spareparts@localhost:5544/test_spareparts' \
SEED_DATABASE_URL='postgresql://spareparts:spareparts@localhost:5544/test_spareparts' \
REDIS_HOST=127.0.0.1 REDIS_PORT=6388 \
npx nx run-many -t typecheck,test,build --all --skip-nx-cache
npm run format:check
npm run lint
```

Results:

- uncached Nx typecheck/test/build passed for all seven projects;
- Prettier passed;
- ESLint exited zero with warnings only and zero errors;
- `git diff --check` passed;
- the API production bundle resolves the payment domain boundary and builds
  successfully;
- payment e2e tests passed against disposable PostgreSQL and Redis;
- direct final test runs passed with 209/209 API tests and 24/24 storefront tests;
- browser possession-token transport is explicitly allowed through API CORS
  (`x-cart-session`) so guest payment/cart recovery works cross-origin.

## Explicitly incomplete payment scope

The following Phase 6 capabilities remain open and must not be represented as
complete:

1. **Single-payment sessions and per-tenant splits** — CONTRACTS-66,
   PRISMA-65, DOMAIN-66, and API-65 remain open. The current implementation
   initiates payment separately for each server-created per-tenant order.
2. **Escrow control and resolution** — CONTRACTS-67, PRISMA-66, DOMAIN-67,
   and API-66 remain open. No escrow/hold orchestration is currently exposed.
3. **Coverage evaluation and reconciliation** — CONTRACTS-65 and DOMAIN-65
   remain open. Payment success is recorded, but no explicit coverage
   evaluation artifact or governed order reconciliation port exists yet.
4. **Refunds and reversals** — deferred by the task documents themselves.
   CONTRACTS-64/PRISMA-63/DOMAIN-64/API-63 are not implemented as active
   endpoints or use cases.
5. **Real provider adapters** — Telebirr, EthSwitch, or card-provider adapters
   are not implemented. The sandbox adapter is a development/test provider
   behind the production-shaped port.
6. **Operational finance surfaces** — tenant/platform observability is limited
   to the API payment read boundary and RLS policy foundation; no finance UI
   or reconciliation console exists.

## Recommended next implementation step

Before starting fulfillment/delivery work, continue the payment program on a
new branch from this payment branch or from its reviewed integration state:

```text
feat/payment-session-escrow
```

Initial scope:

1. reconcile the one-order-per-tenant persistence model with the blueprint's
   customer-facing multi-tenant order concept;
2. implement payment-session contracts and persistence without collapsing
   tenant obligation isolation;
3. implement deterministic per-tenant split calculation and sum invariants;
4. implement explicit coverage evaluation per tenant obligation;
5. implement escrow control state and platform-only resolution endpoints;
6. integrate the storefront checkout success flow with the single-payment
   session boundary rather than independent per-order initiation.

Refund/reversal implementation should remain deferred until the task owner
explicitly expands scope beyond the current MVP deferral notes.
