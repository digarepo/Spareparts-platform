# Release 1 — final independent engineering review

Scope: complete integrated implementation across PRs #162 and #174 through
#180, reviewed against the engineering blueprint, architectural authorities,
and the actual repository state. Evidence dates: 2026-12-25.

## 1. Branch topology and test-inventory reconciliation

The verification chain of the prior phase covered the linear stack
P03 → P04 → P05 → P06 → P07. PR #162 (failed-delivery custody) and PR #174
(P02 physical inventory) are independent siblings cut from dev, so the true
release content is the union of three lineages. All review evidence below is
measured on that union unless stated otherwise.

### Dashboard test count 222 vs 213 — reconciled, not a regression

P02's standalone dashboard run reported 222 passing because the P02 branch
carries inventory-command dashboard specs that the P03–P07 chain never
contained (sibling divergence, not deletion). The integrated union runs the
superset: **230/230 passing**, which decomposes as 213 chain tests plus 17
P02-only inventory surface tests. No test was removed, skipped, or weakened:
a sweep for `it.skip`, `describe.skip`, `it.todo`, `xit`, and `.only` across
all release branches found no weakened or orphaned tests.

## 2. Confirmed defect found and corrected

**D1 — physical-inventory fixture bypassed the production actor-context path
(severity: medium; class: test-validity defect masking integration semantics).**

P03's order-event guard trigger (`actor kind cannot record order events`,
RLS 101) correctly requires a recognized actor kind for order event writes.
The P02-era physical-inventory spec constructed `OrderRepository` over a raw
privileged client without the auth-context extension, so fixture order
creation executed with no actor identity at all. Two consequences in the
integrated tree:

1. `hides physical movement evidence from customer actors` failed
   deterministically (P0001) — the only deterministic failure in the
   integrated suite.
2. Worse, `allows only one winner when walk-in and online checkout race for
the final unit` passed _vacuously_: the checkout leg always rejected for
   the actor-kind reason, so the test never exercised real contention. This
   is exactly the weakened-test class this review exists to catch.

Root cause chain verified by direct probe: `withAuthContext` alone does not
inject ambient context into interactive transactions; production relies on
`PrismaService.patchInteractiveTransactions()`, which the spec's hand-rolled
fake service never applied. Production request paths are unaffected —
checkout executes inside the customer request context through the real
service wiring, and the fail-closed extension makes missing context loud
rather than silent. The defect was confined to test construction.

Correction (committed to PR #174): the spec now constructs the repository
over a real `PrismaService` and creates fixture orders inside the customer
actor context — the exact path production checkout uses. The race test now
exercises genuine contention. Verification: 13/13 passing in isolation.
Regression coverage: the corrected tests themselves are the regression
coverage; a sibling sweep of every `new OrderRepository` construction in
specs found the remaining sites already use the explicit internal-actor
fixture pattern established in `order-event-test-support.ts`.

## 3. Migration and RLS ordering vs DIGA be7cbc6

- Baseline tree be7cbc6 carries 65 migration directories; the release union
  adds 8 (shipment-item returns, physical inventory ×4, order-event outbox
  delivery, merchant notification channels, confirmation policy shadow).
- Fresh replay of the union: **73/73 migrations, 65/65 RLS files clean**
  with zero ordering collisions.
- Populated upgrade rehearsal: baseline schema provisioned on a scratch
  database, populated with representative orders/inventory/tenants, then the
  8 release migrations applied over live data — all `OK`, all 40/40 seeded
  order rows intact with version backfill correct, then the complete ordered
  RLS sequence 65/65 clean. (Applying only the release-era RLS files without
  the foundational files fails by design — they depend on the `app` schema
  and earlier functions; provisioning documentation already requires the
  full ordered sequence.)
- Rollback compatibility: no destructive drops in any release migration. The
  one semantic relaxation is `order_event_deliveries_channel_check` widening
  from `merchant_inbox` to include `web_push`/`sms` — backward-compatible for
  existing rows. Operational requirement documented: before rolling back past
  P04, the worker must be drained/disabled so no rows carrying the new
  channel values remain; the rollback procedure is in the readiness report.

## 4. Inventory invariants across all mutation paths

Mutation surfaces reviewed: fulfillment repository, carts service, inventory
repository, physical-inventory repository/command services, reservation
service, lifecycle service, stock-adjustment service. Coverage evidence in
the integrated suite:

- Atomic claiming under contention: race-for-final-unit (now genuinely
  exercising contention after D1), concurrent retry convergence for sales
  and reversals.
- Exact-once semantics: operation replay idempotency, conflicting-reuse
  rejection, single compensating reversal enforcement, database guard
  triggers rejecting non-exact reversals and nonphysical operation evidence.
- Tenant boundaries: cross-tenant actor rejection before mutation, sale
  history and reversal authority tenant-scoped, customer actors cannot see
  or insert physical evidence (RLS 100 policy recreation verified ordered
  correctly — no later RLS file alters `stock_movements` customer policies).
- Reservation backing: order-inventory conversion atomicity, expiry sweep
  release, fulfillment conversion paths, #162 failed-delivery custody.
- Rollback atomicity: movement evidence rolls back when availability fails.

## 5. Notification boundaries

Coverage confirmed analytically and by suite: recipient eligibility
resolution, tenant isolation, duplicate suppression (delivery dedupe keys),
employee revocation suppression, durable inbox fallback, and the channel
matrix (inbox always-on; web push/sms governed). Cross-test contamination
hardening from P04 remains in place (fixture truncation boundaries).

## 6. Restart and multi-instance scheduler behavior

Inventory of scheduled/background processes: payment reconciliation (advisory
lock), search projection sync, confirmation shadow, order reservation expiry,
order event delivery, compliance upload reaper.

- Order-event delivery: competing SKIP LOCKED claims, lease expiry recovery,
  restart mid-claim, stale-token fencing, duplicate suppression, graceful
  shutdown — all covered by direct tests (P03/P04 suites).
- Reservation expiry: deliberately lock-free; guarded status writes make
  racers produce exactly one successful cancellation (independent per-order
  transactions cannot share a transaction-scoped lock). Correct under
  multi-instance because the guard is the invariant, not the lock.
- Payment reconciliation: advisory lock serializes instances.
- API restarts: deliveries are lease-fenced and re-claimable; in-flight work
  degrades to at-least-once with dedupe — matching the durable design.

## 7. Interference failures classified (not product defects)

The first integrated union run showed 9 failures; 8 were load-induced
timeouts (order-collections e2e ×5, physical inventory ×2 timeouts,
guest conversion 404-under-load) reproduced passing in isolation and absent
entirely in the quiet rerun. Mechanism: parallel suite contention on the
shared test database. The quiet full-union rerun isolated exactly one
deterministic failure — D1 above — now fixed. No test timeouts were
increased and no assertions weakened to achieve green.

## 8. Environment drift corrected

RLS 100 (physical inventory evidence policies) had never been applied to the
local test database — a local provisioning gap, now corrected on both test
and dev databases. Fresh-provisioning correctness was never affected (the
ordered replay applies it), but this materially validates the upgrade-rehearsal
requirement: real deployments must apply the complete ordered sequence.

## 9. Notification latency distribution (measured)

Commit-to-inbox wall time through the production-cadence scheduler (1s
polling interval), 30 samples on a quiet database:

| median | p95    | p99    | max    |
| ------ | ------ | ------ | ------ |
| 1033ms | 1087ms | 1161ms | 1184ms |

Stage honesty: this measurement is event-commit to durable inbox
persistence, which is the authoritative fallback surface. Provider
acceptance (web push/sms transport handoff) is a separate stage measured in
the channel integration suite with controlled transports. Actual device
delivery cannot be measured without real devices and is explicitly not
claimed; the real-device acceptance procedure covers it. The dominant cost
is scheduler poll cadence, not processing: medians cluster just above the
1s interval. All percentiles sit far inside the 5 second pilot goal.

## 10. Worker resource envelope vs DIGA constraints (measured)

Probe methodology: real `OrderEventDeliveryService` against the test
database, 40 seeded order events with authorized recipients, 8 consecutive
worker passes at the maximum configurable batch (100) and concurrency (8) —
four times the production batch ceiling — with GC-forced before/after
sampling.

- Delivered 40/40 in 1784ms wall (about 22 deliveries/sec, single instance)
- CPU: 702ms user + 81ms sys over 1784ms wall during active processing;
  idle cost is one indexed poll query per second, negligible
- Memory: 46MB transient delta at 4x production batch ceiling; steady heap
  61MB; at production defaults (batch 25, concurrency 2) the transient
  envelope is proportionally smaller (estimated 10-15MB)
- DIGA context: the worker shares the API container's 768MB ceiling. The
  worst-case transient footprint fits with wide margin. No separate worker
  service is required at pilot scale; the extraction seam remains a
  deployment decision, not a resource necessity.

## 11. Final integrated verification status

Quiet full-union suite after the D1 correction: **125/125 files,
1084/1084 tests passing, exit 0** with zero interference symptoms. Union
dashboard suite: 230/230. The 8 load-induced timeouts from the contended
run did not reproduce and are classified as harness contention, not product
defects; no timeouts were increased and no assertions weakened.

## Items remaining open in this review

None. All review questions are answered with measurements or suite evidence.
