# API regression investigation — evidence record (Iteration 05 item 10)

Disposable resources created for investigation only: containers `apireg-postgres`
(localhost:5544) and `apireg-redis` (localhost:6380). No shared development,
DIGA, staging or production configuration was modified. No assertions weakened,
no retries added, no tests excluded.

## Topology facts established

- Shared test database `test_spareparts` and the dev database live in the same
  postgres container (port 5434). Dev API traffic and test traffic share the
  instance (`pg_stat_activity` samples in `infra-samples.log`).
- Shared redis holds dev keys in db0 (about 730 keys with TTLs) while tests use
  db15 on the same single-threaded server: dev traffic delays test operations.
- Test cleanup is global truncation, but append-only audit tables are never
  truncated and accumulate cross-run residue on the shared test database
  (`uncleaned-row-counts.txt`): OrderTransitionAudit 1398 rows since Dec 2,
  CatalogMutationAudit 835, TenantSettingsAudit 387, tenant_compliance_documents
  682, search_projection_queue 1. Isolated starts empty.
- Isolated provisioning followed docs/engineering/TESTING-PRINCIPLES.md:
  75 migrations, 64 RLS files in lexical order, ops/reference-data.sql,
  restricted NOSUPERUSER NOBYPASSRLS role with spareparts_app membership.
  Verified structurally identical afterwards: 96 tables, 335 RLS policies,
  68 triggers, 126 functions on both. Raw round-trip latency identical
  (about 37ms per fresh connect+query on both).

## Controlled comparison (host otherwise quiet, alternating modes)

Probe subset of 6 suites (49 tests) covering the historically rotating areas:
order-event-latency, fulfillment-delivery, order-event-delivery,
payment-sessions, physical-inventory, search-postgres.

| run | shared infra | isolated infra |
|---|---|---|
| round 1 | 49/49 pass, 120s | 5 failed, all 15000ms timeouts in fulfillment-delivery |
| round 2 | 49/49 pass | 1 failed, same timeout class, same file |
| single-file physical-inventory | pass | pass (10.9s) |

Earlier runs under heavy host load (a concurrent nx production build):
shared subset passed while isolated subset failed 17/49 across 4 files,
including semantic-looking 404 replays. Reproduced only under load; the same
spec passes isolated on a quiet host. Interpretation: load-induced timeout
abortions cascade into inconsistent mid-test states that surface as
semantic-looking failures in subsequent steps.

## Failure classes observed (never data-semantics assertions)

1. Lease micro-timing races in order-event-delivery worker tests (the original
   rotating failure in full fan-out runs): tests claim with leaseMs 1 and
   recover after a 5ms pause; the reclaim path compares db NOW() against
   app-written expiry inside one transaction. Millisecond-scale event-loop and
   commit timing decide the outcome. Under full nx fan-out (13 parallel
   upstream test tasks boot Nest apps simultaneously) these rotated:
   `claimed: 0` where 1 expected, dead-letter timing, stale-claim fencing.
2. Fifteen-second test timeouts in fulfillment-delivery e2e. The file performs
   long sequential HTTP+database fixture lifecycles per test (for example
   createOrderFixture then multi-status shipment transitions). Marginal time
   budgets tip over under any added latency. The concurrency test relies on
   wall-clock overlap of two simultaneous POST /fulfillments with
   Promise.all; the pg driver emits `client.query() when the client is
   already executing a query` deprecation warnings during the suite, meaning
   some paths serialize on one connection and magnify timing dependence.
3. No test ever failed a data-content assertion on either infrastructure in
   controlled conditions. The differences are time-budget and interleaving
   outcomes.

## Lease-loop experiment (primary rotating file, quiet host, shared infra)

Five consecutive repetitions of order-event-delivery.integration.spec.ts on a
quiet host against shared infrastructure: 5/5 passed (lease-loop-summary.txt).
The same file produced all 3 failures of the full fan-out run.

Synthetic-load control: 3 further repetitions with all 8 cores saturated plus
parallel memory/JSON pressure also passed. Plain CPU saturation alone does not
reproduce the fan-out failure; the full fan-out additionally involves many
parallel Nest application boots (memory churn, GC pauses, connection
contention) peaking exactly when this file runs early in the serial order.

Upstream nx test tasks were checked as an interference channel: packages/db
specs are pure unit tests over URL validation logic and do not connect to the
shared test database, so cross-process database interference from upstream
tasks is not in evidence.

## Interpretation

- The rotating full-suite failures are not explained by shared-infrastructure
  data contamination: isolated infrastructure does not eliminate them and is
  if anything flakier for time-marginal suites when cold.
- Evidence points to timing determinism deficits in specific tests:
  millisecond lease windows measured in wall clock, concurrency overlap
  assumed rather than orchestrated, and 15s budgets marginal for the
  fulfillment lifecycle depth.
- The permanent change should therefore be test-determinism hardening in the
  affected suites (control lease expiry through explicit timestamp writes,
  orchestrate concurrency overlap with barriers, size time budgets to the
  measured lifecycle cost), which strengthens rather than weakens what the
  tests prove. Infrastructure isolation remains optional hygiene, not the fix.

## Fixture lifecycle capture example

`rejects concurrent fulfillment creation that would over-allocate the same
line` (e2e/fulfillment-delivery.e2e.spec.ts:1251): fixture = order with
quantity 2 line, 10 on hand; two simultaneous POST /fulfillments for the full
line quantity; exactly one may win [201, 409]; inventory must end
{onHand: 10, allocated: 2, reserved: 0}. On isolated round 1 this test
consumed its entire 15000ms budget before completing the fixture+request
lifecycle; the same test passes on warm shared infrastructure within budget.
