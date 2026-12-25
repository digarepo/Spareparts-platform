# Order event outbox and merchant delivery architecture

This document is the architecture boundary for the Release 1 durable order-event
system. PostgreSQL is authoritative. Redis is not used for queue durability, and
no broker is introduced for the pilot.

## Authority and data minimization

Order creation and guarded order lifecycle transitions write their order-event
row in the same database transaction as the business mutation. If the business
transaction rolls back, no event exists. If the event insert fails, the business
mutation rolls back.

`order_events` carries only the stable event id, tenant and aggregate references,
aggregate version, status-history transition reference, event type, schema
version, occurrence time, fanout state, and a payload containing exactly
`previousStatus` and `newStatus`. Buyer names, phone numbers, addresses, secrets,
provider payloads, and raw error internals are not queue content.

`app.validate_order_event_insert` is the database truth guard. It verifies that
the order exists, tenant and version match the order row, payload shape and keys
are exact, the referenced status-history row matches both previous and new
status, and customer or tenant actors stay inside their ownership boundary.
Event facts are immutable after insert. Only the system worker may mark fanout
completion, and fanout completion cannot be rewritten.

## Delivery identity and fanout

`order_event_deliveries` is durable work for one event, recipient, channel, and
reminder stage. The unique identity is `(event_id, recipient_account_id,
channel, reminder_stage)`. Release 1 has one channel, `merchant_inbox`, and
three stages: initial, reminder, and escalation. The row stores status,
schedule, attempts, claim ownership and expiry, completion, outcome, a sanitized
diagnostic reference, and provider message reference. A database check couples
state and completion: pending/claimed rows have no completion timestamp, while
delivered/suppressed/dead rows must have one. It does not store buyer
contact details, provider secrets, raw provider payloads, or raw error payloads.
Any future provider message reference must be a non-secret provider acceptance
identifier safe for platform operational review.

Fanout runs in independent short transactions. Each event is selected with
`FOR UPDATE SKIP LOCKED`; delivery insertion uses `ON CONFLICT DO NOTHING`;
`fanout_completed_at` is written in the same transaction. A worker restart may
therefore repeat fanout without duplicating recipient work. Fanout checks the
current order before creating order-action work: if confirmation or cancellation
committed while the worker was down, the event completes without creating an
obsolete call to action.

Recipients are active tenant accounts holding `act:orders`, resolved by the
security-definer `app.order_action_recipients` function. The function returns
account identifiers only and is callable only under the internal system actor.
Every delivery insert revalidates recipient eligibility in the database trigger.

## Claiming, fencing, retry, and suppression

The worker scans `next_attempt_at` using the partial due-work index. Fanout scans use
the partial pending-fanout index on `(occurred_at, id)`, so completed event history is
not reread on every worker pass. It claims a bounded batch in one short transaction
with `FOR UPDATE OF d SKIP LOCKED`,
increments attempts, writes an expiring lease and unique claim token, and commits
the claim before delivery work. Parallel API instances are therefore safe even
without a leader-election dependency.

Delivery completion is fenced by the exact delivery id, claimed state, and claim
token. A late or crashed worker cannot overwrite recovery work. A crashed claim
becomes claimable after lease expiry. If its final allowed attempt expired without
a recorded result, the next claim pass dead-letters it instead of retrying
forever.

Merchant inbox insertion and delivery completion share one transaction. The
inbox row is uniquely keyed by delivery id, so retry after an uncertain commit
produces exactly one visible merchant entry. Inbox content is immutable except
for recipient-owned `read_at`.

Before writing the inbox entry, the worker revalidates current recipient
authorization and current order status. It locks the order row for the short
transaction. This serializes notification visibility with confirmation or
cancellation: a transition either commits first and suppresses the delivery, or
commits after the notification was already visible. Status-change fanout also
suppresses still-pending obsolete order-action deliveries.

Transient failure uses deterministic bounded exponential backoff with jitter.
Rows reaching `max_attempts` become `dead` with a sanitized truncated SHA-256
diagnostic reference. Raw error payloads are not stored in queue rows. The same
reference is emitted in internal warning logs for correlation.

## Worker host and deployment posture

Release 1 deliberately hosts the logically independent worker in the existing
API scheduler pattern. `apps/worker` is not a deployed production host, and
inventing a new service for the pilot would create undeployed infrastructure
rather than improve correctness. The worker remains logically independent: it
has its own identity, system actor, heartbeat row, bounded batch size, bounded
concurrency, short transactions, and failure isolation from request handling.

Scheduler configuration is environmental and bounded:

| Variable                                       |         Default |               Bound | Meaning                                      |
| ---------------------------------------------- | --------------: | ------------------: | -------------------------------------------- |
| `ORDER_EVENT_DELIVERY_WORKER_ENABLED`          | production only |             boolean | starts the scheduler host                    |
| `ORDER_EVENT_DELIVERY_WORKER_INTERVAL_MS`      |            1000 |          1 to 60000 | recurring due-scan interval                  |
| `ORDER_EVENT_DELIVERY_WORKER_INITIAL_DELAY_MS` |            1000 |          1 to 60000 | startup delay                                |
| `ORDER_EVENT_DELIVERY_WORKER_BATCH_SIZE`       |              25 |            1 to 100 | maximum events/claims per pass               |
| `ORDER_EVENT_DELIVERY_WORKER_CONCURRENCY`      |               2 |              1 to 8 | claimed deliveries processed together        |
| `ORDER_EVENT_DELIVERY_WORKER_LEASE_MS`         |           30000 |         1 to 600000 | crash-recovery lease                         |
| `ORDER_EVENT_DELIVERY_WORKER_ID`               |  host/pid/token | operator-controlled | heartbeat identity; normally do not override |

The generated worker id is unique per process start. Do not assign one shared
static id to multiple replicas. A future external push or SMS adapter must not
perform network IO while holding the order row lock; provider submission needs
an explicit post-claim/outbox state design in P04 rather than weakening the
current inbox transaction. The current design makes the internal inbox effect
idempotent; it must never be described as exactly-once SMS or push delivery.
External provider acceptance, delivery, read, and merchant action remain
distinct states for P04.

`order_event_worker_heartbeats` stores one row per worker identity, release
version when available, scan timestamps, completed scan count, sanitized error
reference, and orderly stop time. Heartbeats are operational telemetry, not
audit truth.

Rollback is additive and reversible at the worker boundary: set
`ORDER_EVENT_DELIVERY_WORKER_ENABLED=false` and deploy the previous application
image. Business order writes remain valid because the new tables are additive.
If rolling back before the outbox-aware image, remove or ignore the worker and
operational endpoints according to the release rollback plan; do not delete
historical rows.

## Extraction seam for an independent worker service

The in-process scheduler host is a deliberate Release 1 posture, not a
permanent coupling. The design preserves a clean extraction seam so the
worker can move into an independently deployed service (for example a
hardened `apps/worker` runtime) without redesigning notification contracts
or business logic:

1. **All durable coordination lives in PostgreSQL, not in the host.** Due
   scans, claiming (SKIP LOCKED), lease expiry, claim-token fencing,
   heartbeats, dead letters, and outcomes are database behavior. A second
   host running the same worker class competes safely with the first; the
   integration suite proves concurrent claims cannot overlap and stale
   tokens cannot overwrite recovery work. Extraction is therefore a
   deployment change, not a correctness redesign.
2. **The worker service class has no request-scoped dependency.**
   `OrderEventDeliveryService` depends only on the Prisma service, metrics
   hooks, and value-injected channel configuration/transports. It never
   reads request context, sessions, or NestJS request lifecycle state. Its
   actor boundary is the internal system identity established inside each
   transaction, which is host-independent.
3. **The host adapter is thin and replaceable.** The scheduler contributes
   only: a timer loop, one-process overlap prevention, worker identity
   generation, graceful shutdown drain, and heartbeat stop marking. An
   independent service reimplements these few dozen lines with its own
   supervisor; no business logic moves or changes.
4. **Channel executors are transport-injected.** Web push and SMS are
   constructed from environment configuration at composition time and
   injected as narrow interfaces. Extraction to another process changes
   only where construction happens; executor behavior, cost evidence, and
   outcome vocabulary are unchanged.
5. **Notification contracts are host-neutral.** The merchant-facing API
   reads committed inbox rows and recipient-scoped channel state. It has no
   dependency on where the worker runs, and deep links, payload shapes, and
   outcome semantics never reference the host.

Operational notes for a future extraction: run exactly one logical worker
deployment (multiple replicas are safe through SKIP LOCKED but unnecessary
at pilot scale); keep worker identity unique per process; keep the database
as the only coordination medium; do not introduce a broker as a prerequisite
for extraction, because the durability and recovery semantics are already
PostgreSQL-native.

## Platform operations boundary

The operations surface is platform-only and classified with the other `/admin`
platform routes for the broad rate ceiling. Replay additionally uses the strict
`order_event_replay` abuse lane (10 requests per minute by default,
`RATE_LIMIT_ORDER_EVENT_REPLAY_PER_MINUTE`) because it is a privileged mutation
that requeues durable work:

- `GET /admin/order-event-deliveries/metrics` requires `view:order-event-operations`.
- `GET /admin/order-event-deliveries/dead-letters` requires `view:order-event-operations`.
- `POST /admin/order-event-deliveries/:deliveryId/replay` requires `act:order-event-replay`.

Responses are contract-parsed and contain internal references plus sanitized
diagnostic hashes only. They do not expose recipient account ids, buyer contact
details, raw provider payloads, or raw error messages.

Replay is a governed correction, not a general queue editor. It only reopens a
dead row into pending state, resets attempts and claim/outcome state, preserves
the original scheduling and attempt configuration, and writes a
`platform_audit_events` row in the same transaction. The audit row carries actor,
reason, correlation id, delivery reference, and minimal internal routing
references. The RLS trigger independently rejects platform attempts to retarget
or reshape the delivery.

Canonical platform provisioning grants the view permission to admin, auditor,
support, and operations roles. Replay is granted only to admin and operations.
Deployments must apply `packages/db/ops/platform-staff-roles.sql`; missing
permission rows fail provisioning closed.

## RLS and database posture

RLS file `packages/db/rls/101-order-event-delivery-policies.sql` must be applied
in the ordered RLS phase after the Prisma migration. The application role is
restricted and does not own the tables.

- Customer actors can insert/select only events tied to their own order. This
  supports Prisma `RETURNING` behavior in the transactional write path and does
  not expose data beyond the order status they already own.
- Tenant actors can insert/select events only in their tenant. They cannot read
  or mutate delivery queue rows.
- Platform actors can review events, deliveries, inbox entries, and heartbeats.
  Platform delivery mutation is constrained by trigger to dead-letter replay.
- Only the internal system actor can fan out, claim, complete, suppress, retry,
  dead-letter, and write heartbeats or inbox entries.
- Merchant recipients can read and update only their own inbox rows. The update
  trigger permits no content mutation.
- Deletes are rejected for events, deliveries, and inbox rows.

## Observability

Database-derived operator metrics report current backlog depth, oldest due age,
dead-letter count, retry attempts represented by incomplete work, and initial
event-to-inbox p95 latency over an explicit 24-hour window
(`latencyWindowHours`). The completion-time partial index supports that bounded
latency query; the dead-letter partial index supports current dead-letter count
and newest-first review. Lossy worker metrics hooks additionally count passes,
completions, suppressions, failures, and event-to-inbox latency. Metrics are
observability only and never domain truth.

The minimum operational checks after deployment are:

1. worker heartbeat age is within the configured interval plus a small grace;
2. backlog depth and oldest due age return to zero after synthetic order-action
   work in a non-production environment;
3. dead letters remain reviewed or at zero;
4. `order_event_to_inbox_duration_ms` for the initial stage and the metrics endpoint are
   compared against the pilot p95 target before merchant rollout;
5. warning logs can be correlated through the stored diagnostic reference.

## Rollback and historical coverage

The feature rollback is `ORDER_EVENT_DELIVERY_WORKER_ENABLED=false`. Order creation and governed
transitions remain valid because their events are committed in the same PostgreSQL transaction;
disabling the worker only pauses delivery and lets work accumulate for later recovery. The additive
tables do not need to be dropped for application rollback. Reverting the application to a build that
does not know the tables leaves them unused, but transitions written by that older build do not emit
catch-up events when the newer build returns. Rollback is therefore a notification-coverage loss for
the rollback window, not a corruption of order or inventory truth.

Historical orders are not backfilled with synthetic `order_created` events. Their initial aggregate
version is 1, but notification coverage begins with writes made after this change is deployed.
Creating fictional historical events would misrepresent when the business fact occurred and whom it
should have alerted.

## Current Release 1 boundary

The persistent merchant inbox write is implemented in P03. Merchant-visible
inbox APIs and dashboard surfaces, push subscriptions, expired-subscription
handling, provider outage simulation, minimal lock-screen content, opening-hours policy, reminder
timing configuration, and real or fake push-provider behavior are P04 scope. P03 uses the blueprint's
proposed fixed 5-minute and 15-minute offsets only as durable substrate defaults. P03 restore and
crash evidence uses the internal inbox channel only; no external sending is enabled or required.
