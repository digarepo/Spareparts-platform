# Phase 6 Payment Reconciliation — Completion Record

> **Supersession note:** automatic scheduling, distributed coordination,
> durable coverage projection, projection repair, and platform coverage
> operations visibility are completed in
> `phase-06-payment-operations-hardening-completion.md`. The public-provider
> smoke-test blocker and deferred refund/reversal boundary remain accurate.

## Scope and integration state

This record covers the provider-aware payment reconciliation implementation on
local branch `feat/payment-reconciliation-jobs`, cut from local `dev` after the
Telebirr provider integration.

Primary implementation commits:

```text
9229641 feat(payments): implement provider payment reconciliation
ec4795a fix(payments): validate reconciliation provider selection
```

The branch also contains the operational memorandum:

```text
553813b docs(payments): record public url and reconciliation plan
```

This phase implements the operator-triggered reconciliation boundary. It does
not yet provide a continuously running production scheduler, a distributed job
lock, real public-provider smoke tests, refunds/reversals, or the durable order
projection/event bus.

## Delivered behavior

### Platform-only reconciliation endpoint

A bounded synchronous reconciliation pass is exposed at:

```text
POST /payments/reconciliation/run
```

The endpoint requires platform scope. Customers, tenants, guests, and
unauthenticated callers cannot trigger provider verification work.

Optional request body:

```json
{
  "olderThanMinutes": 5,
  "limit": 25,
  "provider": "chapa"
}
```

- `olderThanMinutes` defaults to `PAYMENT_RECONCILIATION_MIN_AGE_MINUTES` or 5.
- `limit` defaults to `PAYMENT_RECONCILIATION_BATCH_LIMIT` or 25 and is capped
  at 100.
- `provider` optionally narrows the scan to one registered provider.
- Empty bodies are valid and use the bounded defaults.

The operator-safe response summarizes scanned, reconciled, pending, mismatched,
skipped, duplicate, and error outcomes. Raw provider payloads and secrets are
not exposed in the response.

### Interrupted provider-inbox recovery

Before scanning payment state, the runner finds append-only provider inbox rows
still in `received` processing state beyond the cutoff. These rows represent
webhook processing interrupted after durable inbox insertion but before a
terminal processing state.

For interrupted rows the runner:

1. validates that the retained raw payload is a well-formed provider-agnostic
   webhook envelope;
2. confirms the row provider matches the envelope provider;
3. re-verifies interrupted success events server-side when the provider exposes
   a verification API;
4. reuses the same transition pipeline as normal webhook processing;
5. leaves the row unreprocessed when success can no longer be authoritatively
   confirmed;
6. marks malformed or contradictory rows failed without mutating payment truth.

Interrupted inbox rows are processed before payment/session scans so the scan
does not perform stale provider queries for records the inbox can already
converge.

### Provider-verified payment and session reconciliation

The runner scans active direct payments and payment sessions whose records are
older than the configured cutoff. Direct payments belonging to sessions are not
scanned independently because the session is their financial coordination
authority.

For providers implementing `verifyPayment`, the runner:

1. selects the stored provider reference from the payment attempt or session;
2. queries the provider through its authenticated server-side verification API;
3. requires exact amount and currency equality with the internal obligation;
4. validates returned provider and merchant references against references
   stored at initiation;
5. preserves the active state when verification remains pending;
6. rejects mismatched evidence without mutating payment state;
7. skips providers that do not expose server-side verification rather than
   inferring outcomes;
8. skips active records that do not yet have a usable provider reference.

Elapsed time, webhook absence, customer browser return, or checkout timeout are
never treated as proof of success or failure.

### Durable evidence and transition safety

Definitive reconciliation outcomes are written to the append-only provider
inbox before being applied. Evidence ids are deterministic:

```text
verify_<sha256(provider|target-kind|internal-target-id|reference|event-type)>
```

The raw inbox payload is internal-only and records that the evidence source was
server-side provider verification. Duplicate evidence is recognized through the
existing provider/event unique constraint.

After evidence insertion, reconciliation deliberately reuses the same payment
transition machinery as signed webhook processing. Therefore success can create
escrow controls and emit coverage facts exactly once, failure never cancels an
order, late terminal states cannot be rewritten, and timed-out attempts remain
immutable attempt history even when the underlying payment later converges to a
definitive success or failure.

### Payment-session outcomes

For sessions, verified success transitions the session and all per-order payment
records together and creates escrow controls from immutable splits. Verified
failure or cancellation transitions payment truth only; it does not cancel or
rewrite orders and does not create escrow.

## Verification coverage

Persistent coverage includes:

- platform-only authorization enforcement;
- successful direct-payment reconciliation through the real HTTP/payment
  persistence boundary;
- append-only verification evidence creation and processed status;
- no accidental order mutation;
- terminal reconciliation disappearing from later scans;
- failed payment-session reconciliation without escrow creation;
- insufficient coverage preservation after failure;
- late success after attempt timeout without rewriting timed-out attempt
  history;
- complete coverage after verified late success;
- sandbox provider skipped when no server-side verification exists;
- interrupted provider-inbox row reprocessing before payment scans;
- pending provider outcomes preserving active payment state;
- amount-mismatched verification evidence rejected without payment mutation;
- contract validation for bounded requests and provider-event response items.

Targeted reconciliation e2e result:

```text
apps/api/e2e/payment-reconciliation.e2e.spec.ts: 6/6 passed
```

Contract suite result during implementation:

```text
packages/contracts: 32/32 tests passed
```

The disposable local verification environment uses PostgreSQL on port 5544 and
Redis on port 6388 as documented in `docs/engineering/TESTING-PRINCIPLES.md`.
The API e2e command requires the disposable database URLs and Redis overrides;
it must not be run against development or production data.

## Security and integrity invariants

- Reconciliation is platform-only and server-controlled.
- Provider credentials remain server-side and are never accepted from callers.
- Financial success requires authenticated server-side provider evidence.
- Amount, currency, provider reference, and merchant reference mismatches are
  fail-closed.
- Raw provider evidence remains internal to the append-only inbox.
- Existing database lifecycle guards remain authoritative even if concurrent
  webhook and reconciliation execution race.
- Payment failure or cancellation never cancels the underlying order.
- Orders remain the obligation authority; payment records remain financial
  truth only.

## Remaining explicitly open work

1. **Automatic scheduling** — the current boundary is synchronous and
   operator-triggered. Production still needs a scheduler/worker deployment
   decision.
2. **Distributed run coordination** — concurrent workers may duplicate provider
   queries. Existing idempotent evidence and lifecycle guards prevent intended
   duplicate financial application, but a distributed job lock or leader-elected
   scheduler should be added before horizontal production operation.
3. **Real provider smoke tests** — Chapa and Telebirr still require a public
   HTTPS API host/tunnel for complete hosted-checkout callback verification.
4. **Telebirr-specific reconciliation smoke** — the reconciliation path is
   provider-agnostic and Telebirr implements the same verification port, but a
   real Telebirr preorder/query reconcile cycle has not yet been executed.
5. **Durable order projection/event bus** — coverage facts are emitted through
   the existing port but are not yet consumed by a durable order projection.
6. **Finance operations UI** — no administrative reconciliation interface has
   been built.
7. **Refunds/reversals** — still deferred by the payment task documents.

## Recommended next phase

The next payment/platform hardening step should be the durable order projection
or event boundary that consumes payment coverage facts, followed by public
hosted-provider smoke testing once a stable public HTTPS API host exists.
