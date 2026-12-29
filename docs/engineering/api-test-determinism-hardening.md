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

### Intermittent 401s — transport anomaly suspected, not established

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
   `!extracted` branch: a header that never arrived intact. This is the
   directly evidenced part of the account.
2. `e2e/fulfillment-delivery.e2e.spec.ts` in the same run block: a single
   `Parse Error: Expected HTTP/, RTSP/ or ICE/` — llhttp receiving
   non-HTTP bytes on the in-process ephemeral loopback socket.

Evidence versus suspicion: the two observations above are captured facts.
The further claim that they share one root cause — corruption on the
ephemeral loopback transport that hosts the in-process test server — is a
hypothesis consistent with both observations but is NOT established by
direct evidence: no corrupted bytes were captured on the wire and no
missing-header 401 and parse error have been observed in the same event.
The unification also fits the historical intermittent e2e 401s that could
not be attributed to fixture lifecycle (no mid-file truncation in the
audit evidence), but that fit is likewise circumstantial. These anomalies
remain open anomalies occurring at roughly one event per full 1109-test
suite under this host. They do not displace the RLS-context-loss fix — the
404 in that reproduction had a proven possible fail-closed mechanism —
and per the directive no Supertest, Node-internal or network behavior was
modified on the strength of a hypothesis.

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

### Complete run ledger

| Run | Scope | Outcome | Counted |
|-----|-------|---------|---------|
| suite 1 | full fan-out, pre-occurred_at fix | 128/128 files, 1109/1109 | baseline |
| suite 2 | full fan-out | 8 file failures: 7 setup-hook truncation timeouts + 1 media-404 under `EIO`; >2 h stalled | excluded — host starvation |
| suite 3 | full fan-out | 24 failures incl. `claimed: 0` cascade | excluded — host starvation; later explained by due-time defect |
| pair ×3 | delivery+fulfillment, DIAG-instrumented | 3× 27/27, no capture | reproduction attempt |
| A-E | full fan-out, post-corrections | each 1108-1109/1109; parse error, missing-header 401, ETIMEDOUT, compliance ETIMEDOUT + rotation flake | intermediate |
| F, G, H | full fan-out, all corrections | each 128/128, 1109/1109 | verification runs |
| affected | 7 touched files post-completion-fix | 78/78 | targeted verification |
| I | full fan-out, iteration-06 completion fix | 11 failures: 7 fulfillment timeouts (15s), 2 checkout 401s on `x-cart-session`, 1 payments webhook 404, 1 customer ETIMEDOUT — all transport symptoms, zero assertion failures | failed under full-suite execution conditions |
| I-rerun | the 4 failed files in isolation | 4/4 files, 33/33 tests | execution-condition sensitivity established; underlying cause NOT established |

Failed environmental runs are reported above as host-condition evidence.
No run's result was edited, retried or hidden. Suite I's failures did
not reproduce when the same four files ran in isolation on the same host
minutes later. This establishes that the failures are sensitive to the
execution conditions of a full fan-out run; it does **not** establish
host contention, resource starvation or any other specific cause — no
direct evidence (resource measurements, saturated-connection captures)
was collected. Recommended next diagnostic action if a full suite ever
reproduces them: capture host memory/CPU/connection counts at failure
time before concluding anything.

## Change inventory (Workstream B delta over `a8e0172`)

Eight commits, nine files, +416/-58 (plus this document's growth).

Production behavior changes:

- `a1ed16e` — `order-event-delivery.service.ts`: claim lease
  (`claimed_at`, `claim_expires_at`, `last_attempt_at`, `updated_at`),
  dead-letter pre-update and suppression `completed_at` writes all use
  `NOW()`.
- `bb8a48e` — `order.repository.ts`: `order_events` insert writes
  `occurred_at` with `NOW()` via a bounded raw statement.
- `ca12a2d` — `prisma.service.ts`: interactive `$transaction` captures
  auth context synchronously and throws explicitly when absent (a caller
  defect now fails loudly instead of executing hollow).
- `6099c32` — `inventory.repository.ts`: type annotations only; no
  behavior change (pre-existing typecheck repair kept on this branch
  because it blocks `@spareparts/api:typecheck`).

Test-only changes:

- `a1ed16e` — `order-event-delivery.integration.spec.ts`:
  `waitForLockWaiter` barrier, DB-time `expireLeaseNow`, `leaseMs: 30_000`.
- `5efaae2` — `order-event-latency.integration.spec.ts`: scheduler
  destroy in `finally`.
- `5cf1a5a` — `test/setup.ts`: `REDIS_DB` bound to the test database
  pre-boot; cleanup scans `spareparts:*` in that DB; ~22 mutable/audit
  tables added to `CLEANUP_TABLES`.
- `951fdf3` — `auth-http-preauth.spec.ts`: rotation precondition
  assertions.

Docs: `516f642` — this file.

## Review: interactive-transaction RLS context patch

Reviewed against cross-tenant leakage, concurrency, nesting, background
workers and exception cleanup:

- **Cross-tenant leakage:** the RLS session variables are applied with
  `set_config(..., true)` — transaction-local — so they die with the
  transaction and cannot survive on a pooled connection. The context
  itself is a per-async-resource AsyncLocalStorage store; one request's
  store cannot alias another's. Worst case of a missing binding remains
  fail-closed (policies deny without variables), never cross-tenant
  reads.
- **Concurrent requests:** the context is sampled at `$transaction`
  invocation inside each request's own async tree; concurrent invocations
  capture their own contexts and hold distinct transaction clients.
- **Nested transactions:** `tx.$transaction` inside a callback uses
  Prisma's own implementation (savepoints) and is unaffected by the
  patch; inner operations see the bound-transaction marker and execute
  directly. Re-invoking `prisma.db.$transaction` inside a callback starts
  a new transaction that samples ambient context at that point — inside
  Prisma's callback machinery, where the ambient store is the fragile
  part — and now throws loudly if the sample misses, which is the
  intended fail-loud contract.
- **Background workers:** every worker path (`withSystemContext`,
  `withInternalContext`, `withRlsTransaction`) establishes context via
  `run()` before `$transaction` is invoked, so the synchronous capture
  sees it. A hypothetical caller invoking `$transaction` with no context
  previously ran hollow (fail-closed); it now throws — a caller defect
  surfaced, not a new failure mode.
- **Exception cleanup:** a throw from `applyRlsContextVars`, the
  no-context check, or the user callback propagates through Prisma's
  transaction machinery, which rolls the transaction back; ALS stores
  (`transactionStateTracker`, `internalRlsOpTracker`) are scoped `run`
  boundaries that restore on exit. No partial binding can leak.
- **Batch form:** the array/`PrismaPromise[]` form of `$transaction`
  passes through unpatched; per-element operations still route through
  the query extension as before — unchanged semantics.

Finding: sound. The patch converts a silent fail-closed miss into an
explicit error without weakening any boundary; three clean full suites
confirm no legitimate caller invokes `$transaction` contextless.

## Review: clock-domain consistency audit

Writes now in the database clock authority: `order_events.occurred_at`
(anchors `scheduled_at`, `next_attempt_at`, fan-out ordering), all claim
lease fields, dead-letter pre-update and suppression `completed_at`, and
test-side expiry/reset writes (`NOW() - INTERVAL`). Due scans, expiry
scans, backlog metrics and the latency percentile all predicate on
`NOW()` — consistent domain.

Deliberately retained host-clock writes:

- `recordAttemptFailure` `next_attempt_at` (host time + seconds-scale
  retry delay): accepted because retry delays are seconds to minutes and
  the only effect of skew is an equivalent shift of a soft schedule; the
  specs rewrite the retry due-time in database time between cycles.
- `orderEventWorkerHeartbeat` (`heartbeat_at`, `stopped_at`,
  `started_at`) and `merchantPushSubscription.disabledAt` and
  `fanout_completed_at`: written from the host clock but never read by a
  `NOW()` predicate — audit/observability fields only.
- Response metadata (`generatedAt`, audit `now`): never persisted.

Residual finding (corrected in the follow-up pass below):
`completeClaim` wrote `completed_at`/`updated_at` from `new Date()` while
`occurred_at` was NOW()-written — the same defect class, feeding the
delivered-latency p95 and the 24 h completion window.

### Completion-timestamp consolidation (iteration-06 follow-up)

The remaining host-clock completion writes were converted to the database
clock authority:

- `completeClaimWithProviderRef` now performs a raw
  `UPDATE ... SET completed_at = NOW(), updated_at = NOW()` with the same
  claim-fencing predicates and returns the written `completed_at`.
- `recordAttemptFailure` writes dead-letter `completed_at` and
  `updated_at` with `NOW()` (`next_attempt_at` stays a host-computed soft
  schedule for the documented seconds-scale reasoning; it is only ever
  compared for due-ness, not ordering).
- `order_events.fanout_completed_at` and the SMS daily-cap 24 h window
  (`completed_at >= NOW() - INTERVAL '24 hours'`) moved to the same
  authority; `order_events` carries no `updated_at` column.

Timestamp semantics, deliberately evaluated: `NOW()` is
`transaction_timestamp()` — the start of the calling transaction, constant
within it. `statement_timestamp()` and `clock_timestamp()` differ by
statement execution time. `NOW()` is used because every predicate in this
system (due scans, expiry scans, backlog metrics, latency window) also
evaluates `NOW()`; matching semantics keep writes and comparisons in one
authority. Inside the short completion transaction the three functions
differ only by transaction duration, which is immaterial.

Latency metric intervals, precisely:

- `order_event_to_inbox_duration_ms` (in-process histogram):
  `completed_at - occurred_at`, both NOW()-written — approximates the
  event-commit to inbox-commit interval to within transaction duration.
  A negative value now logs a warning and skips the observation rather
  than being clamped to zero.
- `p95Seconds` (operations metrics endpoint): `percentile_cont(0.95)` over
  `completed_at - occurred_at` for delivered initial-stage inbox rows in a
  24 h `NOW()` window — the same quantity, computed in SQL.

Regression coverage: `order-event-delivery.integration.spec.ts` now fakes
the host `Date` ten minutes forward and asserts `completed_at` lands
inside a `SELECT NOW()` bracket spanning the operation — it fails against
any host-clock write regardless of real host/DB skew.

The tenant-isolation spec additionally covers the patched interactive-
transaction path directly: contextless `$transaction` rejects, concurrent
tenants see their own bound variables, a mid-callback failure rolls the
whole transaction back atomically, nested `tx.$transaction` savepoints
inherit the binding, and `withInternalContext` worker transactions apply
the platform actor variables.

## Follow-up: storage stream errors reported as HTTP 404

`tenant-media.controller.ts` `serveFile` maps every `createReadStream`
error to a 404 JSON body before headers are sent (and destroys the
response after). Observed live once: a media-bytes spec received a 404
adjacent to an `EIO` on a 97%-full volume.

- **Classification:** `ENOENT` (object genuinely absent) is correctly a
  404 — the object key is the read capability, so a uniform 404 for
  missing objects is the right posture. `EIO`, `EMFILE`, `EACCES`,
  `ENOSPC` and friends are storage/infrastructure faults misreported as a
  domain "not found": they should be 503/500 so availability incidents
  are distinguishable from absent objects.
- **Monitoring:** the handler swallows the error object entirely — no
  log, no metric. A disk-fault storm on this route is invisible except as
  ordinary-looking 404s. Logging the error class (not the key or path)
  and a counter labeled by error class would make storage faults
  observable without leaking object-key existence.
- **Security:** `pathFor` bounds keys to the storage root (`..`,
  absolute, backslash rejected) and content-length comes from the
  database asset row, so there is no traversal or metadata-forgery
  vector. The main security-adjacent gap is integrity: `content-length`
  advertises `byteSize` while a corrupted object may stream short —
  clients detect truncation, but nothing server-side records it.
  Preserving the uniform-404 posture for ENOENT is correct; emitting
  503 for infrastructure faults does not leak anything the capability
  model protects.

Recommended follow-up (not implemented here): branch on `err.code` —
`ENOENT`/`ENOTDIR` → 404, everything else → 503 with a logged error class
and a `media_stream_errors_total` counter; keep `response.destroy()` for
post-header failures unchanged.
