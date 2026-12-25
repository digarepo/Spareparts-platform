# LeMekina | Product and engineering blueprint v1.0

24 December 2026 · Merchant pilot · Devin execution brief

## 1. Mandate

Act as the implementation owner for the first merchant pilot. Build a working sequence in which a merchant records an in-store sale, receives a timely alert for a new online order, responds from a phone, and can trust the remaining inventory. A buyer should understand whether a store has accepted the order and when to expect action.

The reported DIGA staging baseline is be7cbc6. Reconcile against current origin/dev, open PRs, architecture documents, acceptance register, actual versions, repository instructions and PR #161 before editing. Resolve discrepancies from code and tests. Preserve existing implementations where they meet this brief. Use the repository's existing phase numbering.

Create a versioned task register with dependencies, evidence, exclusions, affected components, acceptance tests, rollout and recovery per task. Commit the plan, then immediately execute the first release below. Keep moving on independent tasks when external dependencies block one. Self-review each change and open small PRs targeting dev. Keep main and DIGA unchanged. No automated merges, public endpoints, infrastructure or access changes, historical data deletion, real payments or outreach under this brief. Use isolated test data. Any later authorized staging database change requires verified backups first. Never request the operator's password.

## 2. First release | Execute now in development

### P01 — Current-state inventory and reproducible tests

Trace checkout, payment state, reservations, order confirmation, explicit fulfillment, physical movements, notifications, scheduled jobs and existing outbox patterns. Identify the system responsible for each quantity and state transition. Check whether an existing queue, worker or inbox can be extended. Verify what happens at dispatch, failed delivery, reshipment, completion and pickup in current dev. Earlier reports disagree about consumption timing. Check the status of PR #162. Preserve exactly-once stock effects and explicit fulfillment creation.

Capture baseline tests and query timings using a restricted PostgreSQL runtime role. Run API suites that share a database serially. Record before-and-after evidence.

### P02 — Physical store sales and stock accuracy | Depends on P01

Extend the merchant Inventory page with Record in-store sale. Support product or SKU search, variant selection, quantity, sale channel, preview of available stock after sale, confirmation and a recent movement history. Start with immediate walk-in sales. A phone order awaiting collection requires a reservation or separate workflow. Never deduct unfinished telephone orders as final sales.

Use the existing inventory service and movement history. Store a unique operation ID, merchant, variant, quantity, staff actor, timestamp, channel and reference. An accidental repeat submission with the same operation ID must have one effect. A conflicting reuse must be rejected. Confirm stock availability under the same concurrency control as online checkout. A stock change and its movement must commit together. Correct errors through an authorized linked compensating movement with a reason. Prevent double reversals. Preserve tenant boundaries and least privilege.

The initial scope covers stock recording. Exclude tender collection, accounting, fiscal invoices and full POS. Keep physical sales distinct from marketplace orders, marketplace commissions and reviews. A physical sale cannot convert, cancel or clear an online order. Provide a simple stock count and discrepancy workflow using existing adjustment controls. Track last physical verification separately from last software update. Allow the merchant to mark a listing unavailable if the physical count is uncertain.

Acceptance scenarios

- With 15 on hand, 1 reserved and 0 allocated, sell 2 in store. Expect 13 on hand, 1 reserved and 12 available. Reverse once and recover the original state.
- Race walk-in and online requests for the last available unit. Only one can succeed. Reserved and allocated stock stay protected.
- Repeating a timed-out submission is safe. Unauthorized users and other stores cannot see or change this movement. Offline failures never display false success.
- Identify shortfalls against committed stock for resolution. Never silently erase a buyer's reservation.

### P03 — Durable order events and delivery worker | Depends on P01

Use PostgreSQL as the durable source for the pilot. Prefer an established compatible repository implementation. Otherwise use a small transactional outbox and delivery table. Do not introduce a broker purely for this release.

Write the business transition and its outbox row in the same transaction under the correct actor and tenant context. Give each event a stable ID, tenant, aggregate ID, transition/version, event type, schema version and time. Store minimal references. Keep secrets and buyer contact details out of queue payloads and logs.

Have a worker claim due rows in short transactions with bounded batches, SKIP LOCKED or equivalent safe claims, expiring leases and recovery for crashed workers. Commit the claim before external network calls. Fence late workers from overwriting later results. Index due work. Enforce unique delivery per event, recipient, channel and reminder stage. Fan-out and marking work processed must be atomic or repeatable without loss. Work under explicit restricted permissions, including cross-tenant scheduling. Do not use a database superuser.

Keep attempts, next attempt time, outcome, sanitized diagnostic reference and provider message reference. Retry transient failures with bounded backoff and jitter. Dead-letter exhausted work for authorized review and audited replay. Suppress obsolete reminders. Recheck authorization, recipient eligibility and current order status before sending. A provider timeout can follow successful acceptance. Use provider idempotency or reconcile ambiguous attempts where possible. Document remaining duplicate risk. Never promise exactly-once SMS or push.

Run a logically independent worker with a heartbeat and bounded concurrency. Reuse an existing supported worker host when safe. Document implications for deployment, worker version compatibility, rollback and startup. Use a durable due-time scan to recover missed wakeups. No dependency on the merchant keeping a dashboard tab open.

Acceptance scenarios

- Roll back checkout and observe no notification. Commit checkout with worker down and observe delivery after restart.
- Test concurrent workers, stale claims, crashes before and after provider submission, expired subscriptions, provider outage, duplicate events, revoked access and tenant isolation.
- Pause the worker, accumulate work, act on an order, then restart. Obsolete calls to action must be suppressed. Test delayed jobs following a database restore in an isolated environment with external sending disabled.
- Measure backlog depth, oldest due age, event-to-inbox time, provider acceptance latency, errors, retries and dead letters. Report a pilot goal of p95 under 5 seconds to durable inbox entry in healthy conditions. Distinguish provider acceptance, delivery, read and action.

### P04 — Merchant inbox and immediate alerts | Depends on P03

Add persistent unread counts, notification history, read state, order deep links, staff routing and preferences. Authorized staff should be able to act from mobile after authentication. Opening an alert cannot confirm an order. Stale alerts must show current status. Show a clear next action on the order.

Implement an opt-in web push adapter and subscription management. Use minimal lock-screen content. Include installation and permission guidance for iPhone and test revocation, sign-out, shared devices and staff removal. Keep in-app history when push is unavailable. Prepare SMS fallback behind configuration. Use an approved sandbox or fake provider only. Report actual iPhone delivery as unverified until a real device test succeeds. Audit any existing service worker before changing cache behavior.

Proposed pilot timings during opening hours in Africa/Addis_Ababa are immediate notification, reminder after 5 minutes and alternate authorized staff escalation after 15 minutes. Keep configurable. Trigger escalation on missing required action, not just unread status. A paid order must never be automatically canceled by a notification timer. Separate operational alerts from marketing. Track delivery costs and apply limits.

### P05 — Confirmation policy | Depends on P02–P04

Implement a feature-gated eligibility decision with reasons. Keep current behavior as the rollout fallback. Start in shadow mode, recording what the policy would decide without altering real orders. Test automation in disposable environments.

Instant confirmation requires a merchant's prior opt-in, eligibility, reliable tracked stock, successful reservation, valid terms, no unresolved exception and verified payment when required. Manual availability checks belong before charging for uncertain inventory where the payment flow permits. Make the estimated response visible before checkout. For conditional or mixed baskets, evaluate each merchant independently and explain partial outcomes before commitment. Snapshot accepted terms. Never infer payment success from a redirect or client assertion.

Preserve the distinction between payment, merchant acceptance, preparation, handover and settlement. Auto-confirmation sends a preparation alert and never creates fulfillment implicitly. Pending-payment expiry, late payment, merchant rejection after payment, refunds and pickup no-shows require explicit recovery paths. Preserve historical COD orders. A payment-disabled environment must not imply payment success.

Test both policies including concurrent events, outside-hours orders, payment failure, retries, rejection, duplicate callbacks, stale stock, conflicting staff actions, reservation expiry and paid orders needing intervention.

### P06 — Mobile and visual consistency | Independent after P01

Use a transparent navy/yellow favicon and a light inverse navy with yellow for dark mode. Preserve the logo geometry and include small-size visual checks. Show the merchant's logo next to the company name with an initials fallback. Improve phone navigation, stock entry, order actions, dialogs, pagination and labels. Preserve role checks and audit semantics. Adopt one primary responsibility per route, with contextual actions for short workflows. Preserve filters and safe return destinations. Do not restructure unrelated routes.

Test Chromium and WebKit, light and dark, widths 320, 375, 390, 430, 768, 1024 and 1440. Exercise a merchant's complete stock-to-order workflow. Include evidence of actual usability and list real-device checks still needed.

### P07 — Pilot evidence and release candidate

Prepare an interview guide and trial for 3–5 Addis Ababa merchants using test orders. Observe a merchant recording a counter sale, correcting a mistake, receiving an order with the dashboard closed and responding without help. Measure task time, errors, stock discrepancies, unacknowledged orders, cancellations and assistance needed. Ask how they record walk-in, phone and mechanic purchases, and which alert channels they will use. Prepare a written pilot invitation and LinkedIn draft. Do not publish or contact anyone.

Prepare a consolidated candidate and evidence report with PRs, checks, screenshots, migration impact, operator actions, restore and rollback implications, remaining failures and external blockers. Separate locally tested, provider-tested, real-device tested, staged and accepted. Avoid claiming a pilot has happened until a merchant actually participates.

## 3. Next releases | Specify dependencies now, defer implementation

| Workstream | Direction and next decision |
|---|---|
| Catalog and vehicle data | Shared identity for confidently matched parts, independent listings for uncertain or unique items. Seller offers own condition, price, photos, warranty and stock. Preserve old IDs. Assess licensing and coverage against local vehicles before importing. |
| Discovery | Shared vehicle selector for merchants and buyers, My Garage, desktop filters and mobile drawer. Preserve verified, declared, unknown and excluded fitment. Normalize identifiers without inferring interchangeability. |
| Promotions | Percentage or fixed discounts per offer. Schedule, validate genuine reference prices, show savings prominently and preserve pricing snapshots through tax, refunds and settlement. |
| Ranking and insights | Start with explainable relevance and fitment. Instrument privacy-conscious events. Compare offers fairly. Provide weekly actionable insights with minimum samples. Separate verified product and merchant reviews. |
| Payments | Chapa sandbox first. Assess telebirr through Chapa and directly. Digital Pay at Pickup only for eligible opt-in stores and in-store handover. No direct cash for new orders once replacement is active. Retain legacy records. |
| Settlement and revenue | Avoid platform custody where supported. Model at least a year of zero platform commission. Decide grace start, fee funding, merchant payout, disputes and refund funding separately with provider and local professional review. |
| Trust and delivery | Merchant vetting, product authenticity, explicit condition, warranty evidence, returns, fraud review and appeals. Merchant and third-party delivery first. Resolve failed-delivery custody before expansion. |
| Communication | Start with support tickets and complaint evidence. Add live conversations later with retention and moderation controls. |
| CI/CD | Automate dev to staging and approved main to production with digest promotion, verified backups, release-bound migration review, health checks and controlled rollback. Protect privileged tools independently. Prepare a pull-based DIGA design and test it on disposable infrastructure first. |
| Maintainability | Keep Prisma for the pilot. Measure real query and debugging pain. Benchmark Drizzle separately under the same RLS policies and transaction scenarios. Preserve one migration authority. |
| Growth | Defer bulk product import, advanced recommendations, native apps and owned delivery until merchant evidence establishes priority. |

## 4. Queue scaling decision

The provided Compose reference caps Redis at 128 MB with noeviction and a 192 MB container limit. It also supports payment and security operations. Confirm current settings before making infrastructure assumptions. Revisit BullMQ with separately budgeted Redis capacity if measured job latency, throughput, delayed work or database load justifies it. Keep transactional event recording and replay protection through any transport change. No RabbitMQ, Kafka or microservice split is required for this pilot.

Engineering references

- [Transactional outbox and duplicate delivery](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)
- [PostgreSQL locking clauses](https://www.postgresql.org/docs/16/sql-select.html)
- [NestJS queue integration](https://docs.nestjs.com/application/queues)
- [BullMQ production considerations](https://docs.bullmq.io/guide/going-to-production)

## 5. Change control

Keep new ideas in a dated backlog. For each addition record the problem, evidence, impacted workflows, alternatives, pilot relevance and decision. Bring forward only critical correctness, trust or pilot blockers. Keep the first release small enough for an actual merchant to test.
