# Phase 6 Payment Operations Hardening — Completion Record

## Scope and integration state

This record covers the final feasible Phase 6 payment-hardening work on local
branch `feat/payment-operations-hardening`, cut from local `dev` after the
provider-aware reconciliation merge.

The branch completes the remaining in-scope MVP hardening items that were open
after operator-triggered reconciliation:

- automatic reconciliation scheduling;
- distributed run coordination;
- durable payment coverage projection;
- convergent repair of missing or stale projection rows;
- platform finance/operations coverage visibility.

Real hosted-provider smoke tests remain operationally blocked because the
platform still has no stable public HTTPS API host or tunnel. Refunds and
reversals remain explicitly deferred by the Phase 6 task documents. The
browser-facing payments observability UI is explicitly assigned to Phase 10
(`ADMINUI10-090`) rather than Phase 6.

## Automatic scheduling and coordination

`PaymentReconciliationScheduler` now runs bounded reconciliation passes inside
the API process. It is enabled automatically when `NODE_ENV=production` unless
explicitly overridden:

```sh
PAYMENT_RECONCILIATION_SCHEDULER_ENABLED=true
PAYMENT_RECONCILIATION_INTERVAL_SECONDS=60
PAYMENT_RECONCILIATION_INITIAL_DELAY_SECONDS=15
```

Local/test environments remain disabled by default. The platform-only endpoint
`POST /payments/reconciliation/run` remains available for explicit operator
runs.

Horizontal coordination uses a transaction-scoped PostgreSQL advisory lock:
`pg_try_advisory_xact_lock`. Exactly one worker can execute a pass at a time.
Both scheduled ticks and operator-triggered endpoint runs use the same lock.
Workers that cannot acquire the lock skip the tick instead of duplicating
provider verification calls; operator requests receive HTTP 409 while another
pass owns the lock. A local in-process guard also prevents overlapping ticks in
the same worker. The database lock is released automatically when the
transaction ends or the worker/database connection fails.

The scheduled pass uses the same bounded reconciliation service as the operator
endpoint; it does not introduce a separate financial transition path.

## Durable payment coverage projection

Payment coverage facts are no longer merely logged. The
`OrderReconciliationPort` is now implemented by a durable projection adapter
backed by `payment_coverage_projections`.

The projection stores, per tenant-scoped order obligation:

- order, tenant, customer/possession identity, and currency;
- exact amount due and amount covered in integer minor units;
- closed coverage status (`insufficient`, `partial`, `complete`);
- contributing successful payment ids;
- evaluation and projection timestamps.

This is explicitly reconstructable financial evidence. It is not order state,
does not transition orders, and does not answer whether an order is complete.
The single-order coverage API still computes current coverage explicitly from
payment facts, avoiding stale read-model semantics for order-level evaluation.

Projection writes are system-mediated. Customer, tenant, and platform reads are
isolated through RLS. Database constraints and triggers enforce:

- non-negative exact minor-unit amounts;
- closed coverage states;
- amount/status consistency;
- immutable obligation identity, currency, and amount due;
- exact equality between amount due and the authoritative order total;
- monotonically non-regressing projection evaluation time.

## Projection convergence and repair

Coverage projection rows are emitted when payment records or sessions are
initiated and after verified provider transitions. Because projection failure
must not rewrite already-committed payment truth, reconciliation also performs
bounded projection repair.

Each reconciliation pass finds obligations whose projection is missing or older
than the latest payment fact, recomputes coverage from authoritative payment
records, and converges the projection. The operator response includes these as
`coverage_projection` items. This closes the transient-write-failure gap without
creating a second financial truth model.

## Platform finance/operations visibility

A bounded platform-only read endpoint now exposes durable coverage projections
for finance operations and the future Phase 10 admin UI:

```text
GET /payments/reconciliation/coverage?tenantId=<ulid>&coverageStatus=complete&limit=50
```

- platform scope is required;
- `tenantId` must be a valid ULID when supplied;
- `coverageStatus` must be one of the closed coverage states;
- `limit` defaults to 50 and is capped at 100;
- results are ordered by projection update time, newest first;
- raw provider payloads and payment-method details are not included.

This endpoint is operational visibility only. It performs no mutation. The
privacy-tiered browser UI remains Phase 10 scope and must apply the redaction
and permission-tier rules in `ADMINUI10-090`.

## Verification coverage

The persistent reconciliation e2e suite verifies:

- successful direct-payment reconciliation;
- durable complete coverage projection content;
- platform-only coverage-list authorization and validation;
- tenant/status-filtered operations visibility;
- missing projection repair during a later reconciliation pass;
- no accidental order mutation;
- failed session reconciliation without escrow;
- insufficient coverage preservation;
- timeout-to-late-success convergence without rewriting attempt history;
- sandbox skip behavior when server-side verification is unavailable;
- interrupted inbox reprocessing;
- pending and mismatched provider evidence safety;
- distributed advisory-lock coordination between concurrent worker instances.

Targeted reconciliation result during implementation:

```text
apps/api/e2e/payment-reconciliation.e2e.spec.ts: 7/7 passed
```

Full verification results are recorded in the final merge summary.

## Explicitly outside this phase or blocked

1. **Real Chapa/Telebirr hosted smoke** — blocked until a stable public HTTPS
   API host or tunnel exists. Required paths remain documented in
   `payment-public-url-and-reconciliation-todo.md`.
2. **Refunds/reversals** — explicitly deferred by DOMAIN-64/API-63 and related
   Phase 6 task documents; no routes are registered.
3. **Browser payments operations UI** — Phase 10 scope (`ADMINUI10-090`), not
   Phase 6. This branch supplies the durable backend projection and read API.
4. **Fulfillment-triggered escrow automation** — Phase 7 integration scope.
5. **Additional production providers** — the provider port is ready, but new
   adapters require authoritative provider contracts and credentials.

## Operational reminders

- Do not commit provider credentials or generated tunnel hostnames.
- Rotate any provider credential that has appeared in chat or shell output.
- Production scheduling must be configured deliberately and observed before
  horizontally scaling workers.
- The advisory lock prevents duplicate concurrent passes; it does not make
  provider verification responses deterministic. Provider evidence validation
  remains the authoritative safety boundary.
