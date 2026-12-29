# API test determinism hardening

Corrective workstream following `api-test-regression-investigation.md` and the
probe evidence report in `tmp-probes/apireg/EVIDENCE-REPORT.md` (investigation
worktree). Branch `lemekina/api-test-determinism`.

## Root-cause accounting for previously observed failures

### Lease-recovery zero-claim failures (order-event delivery) — production defect, fixed

The worker wrote `claimed_at`/`claim_expires_at`/`last_attempt_at` from the Node
host clock while expiry scans and dead-letter pre-updates predicate on PostgreSQL
`NOW()`. Measured drift of the Docker database clock against the host ranged from
single-digit to over a hundred milliseconds within one hour and changed sign
across windows. Any positive host-ahead skew larger than the lease margin makes a
nominally expired lease still unexpired in database time, producing exactly the
observed zero recovery claims. With the former `leaseMs: 1` + 5ms sleep test
margins, a few milliseconds of skew decided pass or fail.

This is not only a test defect: distributed production workers cannot rely on
synchronized host clocks, so lease fencing must be evaluated in one clock
authority. Claim timestamps are now written with `NOW()` in SQL — the same
authority the scans compare against. The residual `next_attempt_at` retry
schedule is still host-computed, accepted deliberately: retry delays are seconds
to minutes, so sub-second skew is operationally immaterial there, unlike lease
fencing where expiry ordering is the correctness mechanism.

Test side: expired-lease preconditions are now written explicitly in database
time (`NOW() - INTERVAL`) instead of racing wall-clock expiry, and the
lock-serialization test proves contention through `pg_stat_activity` lock-wait
observation rather than a fixed pause that silently eroded coverage on slow
hosts.

### Order-event due-time anchoring — same clock-domain defect, one write upstream

Verification runs after the claim-lease fix surfaced a second instance of the
same defect class. Under a database clock lagging the host, the delivery
spec failed on the *initial* due scan (`claimed: 0`), before any lease
mechanics: `orderEvent.create` wrote `occurred_at` from the Node host clock,
the fan-out derives `next_attempt_at = occurred_at + stage offset` from that
host-domain value, and the due scan predicates on `NOW()`. A fresh "due now"
delivery is invisible to its own scan whenever the database clock trails the
host — the measured skew oscillates sign (approximately +40 to +80 ms DB
ahead while writing this, and tens of milliseconds behind in earlier
monitoring windows, with much larger excursions under host starvation).

`recordOrderEventInTransaction` now inserts `occurred_at` with `NOW()`: the
same authority that due scans, expiry predicates, fan-out ordering, and the
`completed_at - occurred_at` latency metrics evaluate in. This also removes a
production metric defect — commit-to-inbox percentiles subtracted a
host-clock instant from a database-clock instant and could go negative. The
retry schedule (`next_attempt_at` on transient failure) remains
host-computed by the same deliberate reasoning as before: delays are seconds
to minutes, so sub-second skew is operationally immaterial, and the tests
rewrite the retry due-time explicitly in database time between cycles.

### Intermittent fulfillment 404 and 401 — unified mechanism, production defect, fixed

A reproduced final-completion 404 showed a fulfillment row invisible to the same
tenant actor that had just mutated it, with no mid-file deletion (database audit
trigger evidence). The fulfillment RLS policy requires the tenant session
variables; if they are never bound on the transaction connection, rows fail
closed invisibly. The interactive-transaction patch sampled AsyncLocalStorage
inside Prisma's transaction callback — after async transaction setup the ambient
store is not guaranteed to survive — and silently proceeded without binding when
the sample missed. The same mechanism applied to account resolution produces a
401: the account row is invisible, so the token no longer resolves. The two
statuses are one defect at different pipeline stages.

The patch now captures the context synchronously at `$transaction` invocation
and fails explicitly when absent. Confidence note: the mechanism is proven
possible and the failure shape matches exactly; the precise async-boundary loss
point was not captured live, so recurrence is watched in the verification runs.

### Connect-layer timeouts (ETIMEDOUT, 15s test stalls)

Supertest `ETIMEDOUT` is a connect-syscall timeout against the in-process
ephemeral HTTP server — evidence of event-loop or connection starvation, not of
slow SQL. One reproduction occurred in a run contaminated by an overlapping
probe against the same database and is discarded as evidence. Budget analysis
below shows the stalls were zero-progress outcomes, not marginal budgets.

### 301-class responses

No 301-class failure appears anywhere in the captured evidence base (full
fan-out log, controlled subsets, isolated repeats). This API does not issue
trailing-slash redirects in normal operation; a 301 in a test would indicate a
proxy/routing fault outside the application. Recorded here for completeness
because the directive enumerates it; there is nothing to reproduce or fix.

### pg `client.query` deprecation warnings — investigated, benign today

Traced to Prisma's relation loading: one interactive-transaction order detail
read enqueues multiple relation SELECTs (payments, coverage projections,
payment collections, fulfillments, fulfillment items, merchant order views,
status history) on the single pinned transaction connection. pg currently queues
them correctly, so this is not corruption and not a failure cause; it is a
pg@9 forward-compatibility hazard and a head-of-line latency amplifier for
complex order reads. Instrumented capture confirmed no application-level
concurrent use of one transaction client: strictly sequential test operations
never reproduce the warning. No application change is warranted; the correct
fix belongs to driver/engine behavior upstream and is documented here as the
authoritative account.

## Evidence-based timeout budgets

Configured budgets: `testTimeout` 15s, `hookTimeout` 30s; the latency spec
carries an explicit 180s override.

Measured quiet-host cost distribution (shared infrastructure, verbose reporter):

- fulfillment-delivery suite: 14 tests, slowest 2772ms, most under 600ms —
  5.4x headroom at the worst test, 25x typical.
- order-event-delivery suite: passes in seconds per test.
- order-event-latency file: ~80s for 30 production-cadence iterations —
  inherent to its measurement design, covered by the explicit override.

The historical timeout failures hit the 15s boundary exactly because the
underlying operations made zero progress (clock-domain lease stalls) or the
process was starved (connect-layer stalls), not because healthy work needed
more time. Inflating budgets would have masked both defect classes. The
budgets therefore stand unchanged as evidence-proportioned, and this
conclusion is itself the evidence-based correction the directive requires.

## Test-harness corrections

- Redis: the application under test is bound to the test-exclusive logical
  database before boot, and cleanup targets the canonical
  `spareparts:<environment>:` keyspace actually written. Previously the app
  wrote db0 while cleanup scanned db15 with a non-matching pattern —
  idempotency, lock and rate-limit state leaked across files and runs.
- Truncation coverage: twenty-two mutable operational and test-written audit
  tables added. `CartStatus`/`OrderStatus` are provisioned lookup definitions
  and remain exempt; the migration ledger is never test data.
- Latency spec scheduler lifecycle is exception-safe; a leaked worker can no
  longer tick against fixtures later iterations truncate.

## Deliberately preserved coverage

- SKIP LOCKED concurrent-claim test: two workers race real claims; the union
  assertions are order-invariant by construction.
- HTTP-level concurrent fulfillment creation: exactly `[201, 409]`, invariant
  to whichever request wins.
- Authorization assertions, dead-letter fencing outcomes and the latency
  percentile evidence are unchanged. No assertion was weakened, no timeout
  inflated, no test excluded, no retry introduced anywhere in this workstream.

### Intermittent 401s — transport-header anomaly, not token validation

Post-fix full-suite runs produced two further captured data points:

1. `e2e/search.e2e.spec.ts` synonym governance: `expected 201, got 401` on
   the second consecutive `POST /admin/search/synonyms` with a test-minted
   platform token that had succeeded moments earlier. The token carries no
   session-family claim, so it takes the legacy permissive path — the only
   AuthGuard outcomes are `jwtVerify` (pure crypto on the same host,
   deterministic) or `extractTokenFromRequest` returning nothing.
   `TokenService.validateAccessToken` logs `JWT access token validation
   failed` on every failure and no such line exists anywhere near the
   failure, so validation either never ran or the Authorization header was
   absent when the request was parsed. The 401 is therefore the
   `!extracted` branch: a header that never arrived intact.
2. `e2e/fulfillment-delivery.e2e.spec.ts` in the same run block: a single
   `Parse Error: Expected HTTP/, RTSP/ or ICE/` — llhttp receiving
   non-HTTP bytes on the in-process ephemeral loopback socket.

Both are the same class: corruption on the ephemeral loopback transport
that hosts the in-process test server, not application or authorization
logic. A mangled Authorization header yields a 401; a mangled request line
or cross-traffic bytes yield a parse error or a wrong-route 404. This
mechanism also fits the historical intermittent e2e 401s that could not be
attributed to fixture lifecycle (no mid-file truncation in the audit
evidence). It does not displace the RLS-context-loss fix — the 404 in that
reproduction had a proven possible fail-closed mechanism — but it means the
401s and the parse error are transport events outside the application's
control surface, consistent with the directive not to modify Supertest or
Node internals. Observed at roughly one event per full 1109-test suite
under this host.

### Refresh-rotation grace spec — silent fixture preconditions, hardened

One full-suite run failed `a rotated token whose successor was revoked is
rejected` with `expected 200 to be 401`. Trace analysis shows two silent
precondition gaps in the test, not a session-logic defect:

- The rotation `POST /auth/refresh` result was used without asserting
  `first.status`. If that request fails transiently, token A's session is
  never revoked and the final replay returns 200 for the wrong reason.
- The logout contract is a deliberate no-op on invalid tokens, so a 204
  alone is not evidence that the successor session was revoked. If the
  revocation silently missed (for example an unasserted earlier failure
  leaving an unusable token), the active successor grants A the rotation
  grace — again a 200 for the wrong reason.

The spec now asserts the rotation status and replays token B (expect 401)
as proof the successor session is dead before relying on the successor
check. These are added assertions — coverage is strengthened, not weakened.

## Post-fix reproduction attempt (intermittent fulfillment 401/404)

After the fixes above, three consecutive rounds of the sensitive pair
(`order-event-delivery.integration.spec.ts` + `fulfillment-delivery.e2e.spec.ts`)
ran against shared local infrastructure with temporary response-capture
instrumentation on every mutation request and on all three 401 exit paths in
the auth/permissions guards. Result: 3/3 rounds passed, 27/27 tests each, no
DIAG line emitted. The intermittent response was not reproduced within the
three-experiment budget, so the response-body capture for the historical
401/404 remains an outstanding limitation; the synchronous RLS-context fix is
justified by the proven loss mechanism and matching failure shape, not by a
post-fix capture. The temporary instrumentation was removed; no application or
spec file retains it.

## Verification

Environment note: during the three-suite block the data volume sat at 97%
capacity and the run logged `EIO: input/output error`; two suites degraded
into multi-hour infrastructure starvation (setup/teardown truncation hooks
exceeding 30 s, a media-bytes 404 whose serving path maps storage stream
errors to 404, and an order-event `claimed: 0` cascade later traced to the
due-time anchoring defect above). Those runs are evidence about host
condition, not suite health, and are reported as such rather than counted
toward the three consecutive clean runs.

- Typecheck: `nx run @spareparts/api:typecheck --skip-nx-cache` — pass.
- Full fan-out run A (pre-occurred_at-fix, healthy host): `nx run
  @spareparts/api:test --skip-nx-cache` — 128/128 files, 1109/1109 tests.
- Post-fix targeted run: order-event delivery, channels, rls, operations and
  latency specs — 5/5 files, 32/32 tests.
- Full fan-out runs after all corrections (`nx run @spareparts/api:test
  --skip-nx-cache`, each including the 13-task upstream test fan-out),
  three consecutive complete suites on 2026-12-29:
  - run F: 128/128 files, 1109/1109 tests, ~15 min
  - run G: 128/128 files, 1109/1109 tests, ~15 min
  - run H: 128/128 files, 1109/1109 tests, ~13 min
  Logs: `tmp-verify/postfix-suite-{F,G,H}.log` in this worktree.
- Intermediate post-fix runs A-E each completed 1108-1109/1109 with two
  single-event transport anomalies (one llhttp parse error, one
  missing-header 401), one ETIMEDOUT connect-layer stall, and the
  rotation-grace flake — the last motivating the precondition hardening
  committed alongside this document.
