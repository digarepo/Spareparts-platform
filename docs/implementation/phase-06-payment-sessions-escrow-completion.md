# Phase 6 Payment Sessions, Coverage, and Escrow — Completion Record

> **Update:** the first real provider slice has now been implemented in
> `docs/implementation/phase-06-payment-provider-adapters-completion.md`.
> Chapa v2 hosted checkout is available behind the provider registry; Telebirr
> and the other provider/operational items listed below remain open.

## Scope and integration state

This record covers the payment-session/coverage/escrow implementation on
`feat/payment-session-escrow`, cut from the reviewed payment-attempt integration
state in local `dev`. The branch is local-only at the time of writing and has
not been merged or pushed.

Relevant branch checkpoints:

- `1c3d13e feat(payments): add session split coverage and escrow foundations`
- `4674bfd feat(api): implement payment sessions coverage and escrow`
- `e1577f8 feat(storefront): integrate checkout with payment sessions`
- `6706818 feat(payments): emit coverage through reconciliation boundary`
- `c68eead fix(payments): preserve provider session evidence and port boundary`
- `adbf8da fix(storefront): preserve payment session order groups during recovery`
- `a9c796c fix(db): enforce payment session split financial invariants`

This completes the MVP payment-session, per-tenant split, coverage-evaluation,
and escrow-control scope described by CONTRACTS-65/66/67, PRISMA-65/66,
DOMAIN-65/66/67, API-65/66, and the payment RLS tasks. It does not complete the
entire payment program: real providers, operational finance surfaces, refunds,
and reversals remain open or deferred.

## Model adaptation: pay once across per-tenant order obligations

The task documents describe a payment session for one customer-facing order.
The implemented order persistence model creates **one order record per seller
tenant** during a multi-tenant checkout. The implementation therefore adapts
the session boundary without changing order truth:

- the customer starts one payment session for one or more server-created order
  identifiers;
- every order identifier belongs to the same customer/possession context;
- every order remains one tenant obligation;
- each session split references exactly one order and exactly one tenant;
- a tenant may appear only once per session in the current schema, preventing
  ambiguous cross-obligation pooling;
- the customer never submits amounts, tenant allocations, or split data.

This preserves the blueprint rule: the customer pays once, while obligation
meaning and financial correctness remain per tenant.

## Delivered behavior

### Contract foundations

`packages/contracts/src/payments` now includes:

- payment-session creation, response, view, and list schemas;
- immutable payment-split schemas using ULIDs and integer minor units;
- explicit payment coverage evaluation schemas with a closed
  `insufficient | partial | complete` status set;
- escrow control, resolution command, and resolution response schemas;
- opaque provider references and customer-safe client actions;
- optional payment-session identifiers on provider webhook envelopes.

Contracts still do not imply order creation, cancellation, completion, or
inventory allocation.

### Persistence and database invariants

Migration `20261127120000_add_payment_sessions_escrow` adds:

- `payment_sessions` — customer-facing pay-once coordination artifact;
- `payment_session_orders` — immutable links to covered order obligations;
- `payment_session_splits` — immutable per-order/per-tenant amount allocations;
- `payment_escrow_controls` — per-split fund-control records;
- a nullable `payment_session_id` link on obligation payment rows;
- a nullable payment-session reference on provider inbox events.

Important constraints include:

- unique `(customer_id, idempotency_key)` for replay-safe session creation;
- unique `(payment_session_id, tenant_id)` and `(payment_session_id, order_id)`;
- unique non-null `(provider, provider_session_reference)`;
- one escrow control per payment split;
- positive integer minor-unit amounts and ISO currency format checks;
- closed payment-session and escrow status sets;
- resolution/status consistency checks.

`packages/db/rls/056-payment-session-escrow-policies.sql` enables and forces
RLS on the new tables. Customer, tenant, platform, and system visibility are
separated. Financial writes remain system-mediated. Splits, order links,
provider references, amounts, resolution outcomes, and escrow obligation
references are protected by database immutability/transition guards. Tenant
actors can observe their own split/escrow rows but cannot mutate financial
control state.

Split computation is deterministic in the domain/application boundary, and the
database now also defends the financial invariant: each split must exactly
equal its order obligation in minor units, and a deferred constraint trigger
rejects any committed session whose non-empty split sum does not equal the
session total. Because splits and order links are immutable, that committed
invariant cannot be rewritten later.

### Domain behavior

`domains/payments` now provides framework-independent behavior for:

- deterministic per-tenant payment-session split computation;
- exact split summation;
- duplicate-tenant and mixed-currency rejection;
- explicit payment coverage evaluation;
- deny-by-default payment authority checks;
- platform-only escrow release/return validation;
- the order-reconciliation port boundary.

Coverage evaluation counts successful payment facts only. Failed payments do
not cover an obligation. Refund-aware subtraction remains impossible until the
deferred refund/reversal records are introduced; this limitation is explicit
in the domain implementation.

### Order reconciliation boundary

`OrderReconciliationPort` is now the explicit boundary through which payment
coverage facts are emitted after successful payment-state transitions.

The MVP API adapter, `LoggingOrderReconciliationPort`, emits structured
application events without mutating orders. This is intentionally not a hidden
`markOrderPaid` side effect. When a future order projection, outbox, or
cross-module event bus exists, the adapter can be replaced without changing
payment semantics.

The payment-session e2e overrides this port and verifies that:

- successful multi-tenant payment emits complete coverage facts for each
  tenant obligation;
- failed payment emits insufficient coverage facts without changing orders.

### API behavior

Implemented endpoints include:

- `POST /payments/sessions` — customer-scoped pay-once initiation;
- `GET /payments/sessions/:id` — customer-visible session lookup;
- `GET /payments/sessions/order/:orderId` — customer recovery lookup;
- `GET /payments/coverage/order/:orderId` — customer-visible explicit coverage;
- `GET /payments/tenant/coverage/order/:orderId` — tenant-visible coverage;
- `GET /payments/escrow/session/:sessionId` — customer-visible escrow controls;
- `POST /payments/escrow/:id/release` — platform-only release to tenant;
- `POST /payments/escrow/:id/return` — platform-only return to customer.

Session initiation behavior:

- validates ownership of every order under the customer/possession context;
- rejects terminal/ineligible orders;
- derives all amounts server-side from immutable order snapshots;
- computes deterministic tenant splits and validates exact total equality;
- rejects duplicate/missing obligations and mixed currencies;
- rejects obligations already paid or actively being paid;
- supports idempotent replay and rejects conflicting key reuse with `409`;
- persists session, order links, splits, and obligation payment rows atomically
  before provider invocation;
- records provider initiation failure as payment failure without cancelling
  any order.

Webhook behavior now supports payment-session mapping by internal session id
or opaque provider session reference. A mapping regression was fixed so a
direct-payment webhook without session identifiers cannot accidentally match
an unrelated session for the same provider.

On successful session payment, the API atomically:

- transitions the session and obligation payment rows;
- creates one `in_escrow` control per immutable tenant split;
- emits explicit coverage facts through the reconciliation port.

On session failure, the API:

- marks session and obligation payment rows failed;
- creates no escrow controls;
- leaves every order status unchanged;
- allows a fresh session retry with a fresh idempotency key.

Escrow resolution behavior:

- requires platform scope;
- is idempotent by resolution key;
- releases or returns each tenant split independently;
- rejects resolution of an already resolved control with a different action or key;
- never grants tenants direct financial control.

`policy_redirect` exists in the closed resolution vocabulary as a reserved
future resolution meaning, but no operational redirect endpoint is exposed in
this MVP because API-66 requires only release and return.

### Storefront behavior

The storefront checkout now uses payment sessions exclusively for online
payment initiation:

- one payment-session idempotency key is derived from the checkout conversion;
- all order identifiers produced by one multi-tenant checkout are submitted as
  one customer-facing session;
- the browser never sends amounts or split allocations;
- payment success/failure pages poll customer-safe session state;
- the recovery panel represents the complete order group rather than separate
  per-order payment flows;
- terminal failure permits a fresh session with a fresh key;
- pending/processing/authorized/held states are not blindly retried;
- customer copy states that payment failure does not cancel the orders;
- provider client actions remain opaque and are displayed only as safe redirect
  or instruction actions.

The older direct `POST /payments/intents` endpoint remains available as the
single-obligation payment-attempt boundary delivered in the previous slice, but
it is no longer used by storefront checkout. Payment application logic now
depends on the provider-agnostic `PaymentProviderPort` injection boundary
rather than the concrete sandbox adapter; sandbox remains the only configured
provider implementation.

## Persistent verification coverage

Key coverage includes:

- `packages/contracts/src/payments/payments.contracts.spec.ts`
  - session/split wire schemas;
  - coverage closed states;
  - escrow command/response schemas;
  - exact money and lifecycle invariants;
- `apps/api/src/modules/payments/tests/payment-session-domain.spec.ts`
  - deterministic split ordering;
  - duplicate tenant rejection;
  - mixed-currency rejection;
  - exact split sums;
  - explicit coverage evaluation;
  - deny-by-default escrow authority;
- `apps/api/e2e/payment-sessions.e2e.spec.ts`
  - two-tenant guest checkout;
  - one idempotent payment session;
  - split sum equality;
  - conflicting idempotency-key reuse;
  - pre-payment insufficient coverage;
  - signed success webhook;
  - duplicate webhook dedupe;
  - per-tenant payment success;
  - complete coverage evaluation;
  - per-split escrow creation;
  - platform-only release and idempotent replay;
  - rejection of conflicting resolution after release;
  - customer isolation;
  - failure isolation from order state;
  - fresh session retry after terminal failure;
  - coverage facts emitted through the reconciliation port;
  - provider-inbox session linkage;
  - timeout-then-success reconciliation without stale failure reasons;
  - database rejection of mismatched split amounts and mismatched split sums;
- `apps/api/e2e/payments.e2e.spec.ts`
  - direct payment webhook behavior, including the regression that webhooks
    without session identifiers cannot map to arbitrary provider sessions;
- `apps/storefront/app/lib/payment/payment-recovery.spec.ts`
  - payment-session retry eligibility;
  - terminal versus uncertain outcome handling;
  - customer-safe copy;
  - opaque client-action parsing.

## Verification results

Fresh-database verification used a newly created disposable database and the
privileged migration role:

```sh
DATABASE_URL="$SEED_DATABASE_URL" npm run migrate:deploy --workspace=@spareparts/db
DATABASE_URL="$SEED_DATABASE_URL" npx prisma migrate diff \
  --config packages/db/prisma.config.ts \
  --from-config-datasource \
  --to-schema packages/db/prisma/schema.prisma \
  --exit-code
for policy in packages/db/rls/[0-9]*.sql; do
  DATABASE_URL="$SEED_DATABASE_URL" npx prisma db execute \
    --config packages/db/prisma.config.ts --file "$policy" || exit 1
done
```

Results:

- all 11 migrations applied successfully;
- Prisma schema drift check reported no difference;
- the complete ordered RLS bootstrap applied successfully twice.

Repository verification command:

```sh
TEST_DATABASE_URL='postgresql://test_spareparts:test_spareparts@localhost:5544/test_spareparts' \
DATABASE_URL='postgresql://spareparts:spareparts@localhost:5544/test_spareparts' \
SEED_DATABASE_URL='postgresql://spareparts:spareparts@localhost:5544/test_spareparts' \
REDIS_HOST=127.0.0.1 REDIS_PORT=6388 \
npx nx run-many -t typecheck,test,build --all --skip-nx-cache
```

Final verification results on the completed branch:

- the uncached Nx typecheck/test/build gate passed for all seven projects;
- payment-session e2e passed 3/3 tests;
- direct payment e2e passed 2/2 tests;
- storefront tests passed 27/27;
- `npm run format:check` passed;
- `npm run lint` exited zero with zero errors and warnings only;
- `npm run test:lint` passed 15/15 tooling regression tests;
- `git diff --check` passed.

The fresh-database run used `payment_session_final_24873`; all 11 migrations
applied, drift detection reported no difference, and the complete ordered RLS
bootstrap succeeded twice, including the deferred split-sum integrity trigger.

## Explicitly incomplete payment scope

The following capabilities remain open and must not be represented as complete:

1. **Real provider adapters** — Telebirr, Chapa, EthSwitch, and card-provider
   adapters are not implemented. The sandbox adapter is a development/test
   provider behind the same semantic boundary.
2. **Provider credential/configuration management** — no production credential
   loading, rotation, or per-provider operational configuration exists yet.
3. **Order projection/event bus** — coverage reconciliation is emitted through
   an explicit port and structured logging adapter, but no durable order
   projection or cross-module event bus consumes it yet.
4. **Refund/reversal implementation** — deferred by the phase task documents.
   Current coverage does not subtract refunds or reversals because those
   additive financial correction records do not exist yet.
5. **Escrow automation** — release/return is platform-governed and manual/API
   driven. Fulfillment completion does not yet trigger escrow resolution.
6. **Policy redirect operations** — reserved in the resolution vocabulary but
   intentionally not exposed as an endpoint in this MVP.
7. **Finance/reconciliation UI** — tenant/platform API visibility exists, but
   no operational finance console exists.
8. **Session timeout reconstruction** — uncertain processing sessions correctly
   block blind customer retry, but provider-specific reconciliation jobs are
   not yet implemented.

## Recommended next implementation step

Create the provider-adapter branch from the reviewed/integrated state of this
branch:

```text
feat/payment-provider-adapters
```

Initial scope:

1. formalize provider capability/configuration contracts;
2. add sandbox-quality Telebirr and Chapa adapters behind the existing provider
   port without weakening webhook verification or internal identifier authority;
3. add provider-specific credential validation and fail-closed startup behavior;
4. map provider-native outcomes onto the existing append-only webhook/event
   semantics;
5. extend e2e coverage with provider-mocked success, failure, replay, timeout,
   and malformed-signature cases.

Telebirr and Chapa sandbox credentials are not required for the semantics
completed here. They become necessary when real adapter integration begins.
