# P01 current-state inventory and reproducible evidence

Date: 2026-12-24
Reconciliation reference: `origin/dev` at `89b6726`
Status: evidence captured

This document records what current `dev` actually does before Release 1 implementation. It distinguishes verified code behavior, local test evidence, open unmerged work, and remaining uncertainty.

## 1. Method

Evidence sources:

- Direct source trace of order, inventory, fulfillment, payment, mail, scheduler, RLS, deployment, and dashboard code.
- Open pull-request metadata through GitHub.
- A clean baseline nx test run on `dev`.
- Restricted-role SQL timing captures against local `test_spareparts`.
- Existing architecture documents under `docs/architecture` and operations documents under `docs/ops`.

No application, schema, migration, infrastructure, or deployment state was changed for this inventory.

## 2. Repository reconciliation

`be7cbc6`, the reported DIGA staging release, is an ancestor of current `origin/dev` (`89b6726`). The commits between them are deployment hardening and operations documentation; no application-tree divergence requiring a separate implementation baseline was found.

Open pull requests that affect interpretation:

- PR #162, `fix/shipment-failed-custody`, is open and unmerged with green CI. It changes failed-delivery custody semantics and adds shipment item returns plus migration and RLS 098. Details below are therefore split into current `dev` behavior and pending PR behavior.
- PR #161, cross-application UI/UX assessment, is open and unmerged with green CI. It is documentation input for P06, not merged standards yet.
- PR #159 and PR #160 are release documentation PRs. Their test checks pass, while their quality-gates checks are currently failed. They are inputs to CI/CD and release documentation work, not authoritative application behavior.
- PR #126 is the long-running `dev` to `main` promotion PR. Release 1 does not merge or update `main`.
- PR #157 is a Dependabot PR targeting `main`; it is outside Release 1.

## 3. Baseline automated verification

Command:

```sh
npx nx run @spareparts/api:test --skip-nx-cache
```

Observed result on clean `dev` at `89b6726`:

- Started: 2026-12-24T06:35:01Z
- Finished: 2026-12-24T06:40:41Z
- Exit code: 0
- Duration: 340 seconds overall; API vitest duration 314.02 seconds
- Result: 104 test files passed, 958 tests passed, 0 failed
- Nx also ran the upstream dependency test/build tasks for contracts, db, observability, search-infrastructure, ui, and storefront.

Expected noise in the output includes deliberate error-path test logs, `RESEND_API_KEY` warnings, unavailable Elasticsearch warnings, and search authorization-context warnings from negative tests. These do not represent failing tests.

## 4. Restricted-role baseline query evidence

The local test database is PostgreSQL on port 5434. The runtime test principal is `test_spareparts`, a `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` role provisioned by `tooling/provision-test-database.mjs` with membership in `spareparts_app`.

Dataset caveat: the test suites clean tenant/order/inventory fixtures. At capture time the local database contained zero tenants, zero orders, zero inventory rows, zero stock movements, and 507 notification-event rows. These timings validate query shape, index selection, planning cost, and restricted-role execution. They are not production-scale latency measurements and must not be reported as such.

Each query ran inside a transaction with transaction-local `app.actor_kind='tenant'` and a tenant GUC. `EXPLAIN (ANALYZE, TIMING OFF, BUFFERS)` was run three times. Values below are the three execution times in milliseconds.

| Query surface                         | Rows returned |   Execution ms runs | Plan evidence                                                                                           |
| ------------------------------------- | ------------: | ------------------: | ------------------------------------------------------------------------------------------------------- |
| Tenant order page, newest 20          |             0 | 0.189, 0.138, 0.048 | Index scan on `orders_tenant_id_customer_id_idx` with tenant index condition, then sort                 |
| Tenant inventory page, newest 20      |             0 | 0.099, 0.044, 0.045 | Index scan on `inventory_items_tenant_id_catalog_variant_id_key` with tenant index condition, then sort |
| Tenant stock movement page, newest 50 |             0 | 0.046, 0.083, 0.042 | Index scan on `stock_movements_tenant_id_inventory_id_idx` with tenant index condition, then sort       |
| Recent notification events, newest 50 |            50 | 0.388, 0.393, 0.236 | Sequential scan of 507 rows, top-N sort                                                                 |

Useful index observations:

- Tenant order and inventory reads already use tenant-leading indexes in the empty dataset.
- Stock movement reads use the tenant/inventory index but a created-at ordering index may become relevant as movement volume grows.
- `notification_events` is an append-only global mail ledger, not a tenant merchant inbox. It currently performs a sequential scan for newest-first reads at this small size.

After P02/P03/P04 implementation, repeat equivalent measurements with the new physical-sale, outbox, delivery, inbox, and due-scan queries. Report dataset size and do not compare these empty-table timings directly with populated-table results.

## 5. Quantity ownership and transition responsibility matrix

| Quantity or state                      | Authoritative owner and transition point                                                                                                                                                                                                                                 | Evidence                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `on_hand_quantity`                     | Inventory item row in PostgreSQL. It does not change at checkout. It decreases permanently only at physical custody transfer or governed inventory adjustment.                                                                                                           | Checkout creates reservations only at `apps/api/src/modules/orders/repositories/order.repository.ts:193-247`. Custody transfer behavior is in `apps/api/src/modules/fulfillment/fulfillment.repository.ts:397-413` and `502-707`.                                                                                           |
| `reserved_quantity`                    | Inventory item row, incremented transactionally during cart-to-order conversion by a guarded raw SQL update requiring sufficient available stock. Released transactionally on cancellation or reservation-expiry cancellation.                                           | Checkout guarded update at `order.repository.ts:193-247`; cancellation release at `order.repository.ts:855-892`; expiry sweep at `apps/api/src/modules/orders/order-reservation-expiry.scheduler.ts:92-158`.                                                                                                                |
| `allocated_quantity`                   | Inventory item row, moved from reserved to allocated when an explicit fulfillment is created.                                                                                                                                                                            | Fulfillment creation calls `consumeReservedInventory` at `apps/api/src/modules/fulfillment/fulfillment.repository.ts:196-202`; conversion implementation is `771-839`.                                                                                                                                                      |
| Available stock                        | Derived as `onHand - reserved - allocated`; not separately authoritative.                                                                                                                                                                                                | Checkout SQL guard uses `on_hand_quantity - reserved_quantity - allocated_quantity >= quantity` at `order.repository.ts:197-202`; inventory operational list computes it in `apps/api/src/modules/inventory/repositories/inventory.repository.ts:913-924`.                                                                  |
| Stock movement evidence                | `stock_movements` row in same transaction as the inventory effect. It is evidence, not the quantity authority.                                                                                                                                                           | Checkout reservation movement `order.repository.ts:236-247`; cancellation release movement `order.repository.ts:880-891`; shipment/pickup movements `fulfillment.repository.ts:551-562`, `609-620`, `693-704`; inventory adjustment movement `apps/api/src/modules/inventory/repositories/inventory.repository.ts:152-170`. |
| Order status                           | `orders.status`, changed only through validated transitions. Tenant transitions use a guarded `updateMany` on the pre-validated current status and write status history plus transition audit in the same transaction.                                                   | `transitionTenantOrder` at `order.repository.ts:786-920`; transition matrix at `998-1017`; denied-transition audit in `apps/api/src/modules/orders/services/order.service.ts:536-598`.                                                                                                                                      |
| Reservation expiry cancellation        | Order reservation expiry scheduler scans expired active order reservations in bounded batches under internal system context and uses the same guarded cancellation path. It never cancels confirmed orders.                                                              | `order-reservation-expiry.scheduler.ts:8-19`, `64-91`, `92-158`.                                                                                                                                                                                                                                                            |
| Payment coverage                       | `payment_coverage_projections` is a reconstructable projection written by the payment reconciliation adapter. It does not mutate order lifecycle, inventory, or fulfillment.                                                                                             | `apps/api/src/modules/payments/reconciliation/durable-order-reconciliation.port.ts:1-74`; schema at `packages/db/prisma/schema.prisma:1652-1671`.                                                                                                                                                                           |
| COD completion eligibility             | `completed` requires an active recorded collection for cash-obligation orders. Payment-disabled deployment facts are read from `PAYMENT_PROVIDER_DRIVER`; payment success is never inferred from redirects or client assertions.                                         | `order.repository.ts:1029-1089`.                                                                                                                                                                                                                                                                                            |
| Fulfillment status                     | Fulfillment rows are explicit tenant operations. Creating fulfillment converts reservation quantity into allocation; it never happens implicitly at order confirmation.                                                                                                  | `fulfillment.repository.ts:132-209`.                                                                                                                                                                                                                                                                                        |
| Carrier shipment custody               | Shipment transition to `handed_to_carrier` consumes shipped quantity from on-hand and allocated quantity in the same transition transaction. Partial shipment consumption is quantity-precise through `consumedQuantity`.                                                | `fulfillment.repository.ts:397-405`, implementation `510-564`.                                                                                                                                                                                                                                                              |
| Pickup custody                         | For `in_store_pickup`, fulfillment completion consumes allocated quantity from on-hand and allocated quantity in the same transition transaction. Completion is terminal and single-entry.                                                                               | `fulfillment.repository.ts:244-253`, implementation `656-707`.                                                                                                                                                                                                                                                              |
| Failed shipment custody on current dev | Current dev treats failure after handoff as physical return to merchant custody and restores consumed units to on-hand plus allocated state. This is the disputed behavior corrected by open PR #162.                                                                    | `fulfillment.repository.ts:407-413`, implementation `566-622`.                                                                                                                                                                                                                                                              |
| Fulfillment completion for carrier     | Carrier fulfillment completion requires every unreversed allocation to be fully consumed, which means full dispatch before completion.                                                                                                                                   | `fulfillment.repository.ts:624-646`.                                                                                                                                                                                                                                                                                        |
| Fulfillment cancellation               | Cancelling fulfillment reverses unconsumed allocations. Quantity returns to reservation when the order obligation is still active, allowing replacement fulfillment; it leaves allocated state without reservation restoration if the order was cancelled independently. | `fulfillment.repository.ts:236-242`, implementation `709-769`.                                                                                                                                                                                                                                                              |

## 6. Order transition facts

Current valid order transitions in `OrderRepository.validateStatusTransition`:

- `pending` to `confirmed` or `cancelled`
- `confirmed` to `in_progress` or `cancelled`
- `in_progress` to `shipped`, `cancelled`, or `failed`
- `shipped` to `completed` or `failed`
- `completed` and `cancelled` terminal
- `failed` to `pending`

Tenant transitions are atomic. The order read validates transition eligibility, `completed` invokes the collection gate, and the actual write is guarded on the still-current status. A racing transition fails closed with conflict rather than overwriting the winner. Cancellation releases active inventory reservations in the same transaction. `orderStatusHistory` and successful `orderTransitionAudit` rows are written in the same transaction. Denied transitions are separately audited in service code under internal system context with sanitized classification, not raw payloads.

Important operational implication for P03/P04: order creation and merchant transition points are already durable transaction boundaries. They are suitable places to enqueue order-event outbox rows, provided the outbox insert is added inside those same transactions and carries minimal references.

## 7. Inventory and merchant capability facts

Existing inventory API capabilities in `apps/api/src/modules/inventory/inventory.controller.ts` include adjust, reserve, release, sellability, allocate, allocation reversal, initialization, and operational list reads. Mutations use `@RequiresPermission('act:inventory')` and derive tenant scope from authenticated context rather than client-supplied tenant identity.

Existing repository behavior:

- Adjustments load current state, domain-validate the result, and use a compare-and-set style guarded update inside an RLS transaction.
- Stock movement creation shares the transaction with the inventory quantity update.
- Database constraints enforce nonnegative quantities and `reserved + allocated <= on_hand` (`packages/db/prisma/migrations/20261202133000_inventory_quantity_invariants/migration.sql`).
- Movement reason codes currently allow `opening`, `restock`, `correction`, `damage`, `shrinkage`, and `return` (`packages/db/prisma/migrations/20261202123000_inventory_movement_reason_codes/migration.sql` and `20261220180000_inventory_opening_reason_code/migration.sql`).
- `getAdjustmentHistory` already reads up to 50 recent stock movements through tenant-scoped inventory detail (`stock-adjustment.service.ts:195-223`, `inventory.repository.ts:947-986`).

Merchant dashboard inventory page already supports governed stock adjustment, untracked-variant initialization, sellability actions, degradation-aware inventory rows, audit/correlation references, and a reason-coded adjustment dialog.

Gaps that P02 must close:

- No first-class physical-sale record exists.
- No unique client operation ID or conflicting-reuse rejection exists for inventory mutations.
- No sale channel field exists.
- No linked compensating reversal state or double-reversal prevention exists for a sale.
- No merchant-facing recent physical movement history exists even though repository history support exists.
- No physical stock-count verification timestamp exists separate from `updatedAt`.
- No uncertainty workflow that connects a physical count to marking a listing unavailable exists.

## 8. Fulfillment, dispatch, failure, reshipment, completion, and pickup

Current dev behavior, verified in `fulfillment.repository.ts`:

1. Fulfillment creation is explicit. It validates composition, creates fulfillment rows, and converts reserved quantity to allocated quantity in one transaction.
2. Creating a shipment does not consume stock. Shipment composition only records quantities.
3. Carrier handoff (`handed_to_carrier`) consumes shipment quantities from on-hand and allocated quantity. Allocation rows track `consumedQuantity`; full consumption sets `consumedAt`.
4. Failure before handoff consumes nothing. Failure after handoff currently restores consumed quantity to on-hand plus allocated state, making units available for replacement shipment.
5. Because failure is terminal per shipment, restoration is single-entry in current dev. A replacement shipment can be created because fulfillment composition excludes failed shipments when computing existing shipment quantities.
6. Carrier fulfillment completion is blocked until all unreversed allocation quantities are fully consumed. This prevents completion before full dispatch.
7. Pickup fulfillment consumes stock only when the fulfillment is completed.
8. Cancelling fulfillment reverses unconsumed allocations and can return them to reservation for a still-active order obligation.

Open PR #162 changes item 4: failed delivery no longer assumes goods have returned to merchant custody. It adds explicit per-item return receipt with `restocked`, `damaged`, and `lost` dispositions, cumulative caps under advisory lock, a `shipment_item_returns` table, migration, and RLS 098. Its CI is green but it is unmerged. Release 1 implementation must not rely on the old automatic restoration semantics as final product behavior.

## 9. Payment state facts

Payments already have a durable provider-event inbox (`payment_provider_events`) keyed by provider and provider event ID. Processing state is stored on the event row. Provider-event application uses system-mediated transactions and financial evidence matching. Late events can be observed without rewriting terminal state.

Payment coverage is projected separately into `payment_coverage_projections` by `DurableOrderReconciliationPort.publishPaymentCoverage`. That projection is convergent, validates amount/currency/order obligation consistency, and never mutates order lifecycle, inventory, or fulfillment. Interrupted provider inbox rows can be reprocessed through the payment reconciliation service. The payment reconciliation scheduler uses a transaction-scoped PostgreSQL advisory lock (`0x50594d54`) and an internal system context.

Important boundary for P03/P04/P05: payment infrastructure is a provider-event inbox and reconciliation system, not a merchant operational notification queue. It proves the repository already accepts durable PostgreSQL-backed asynchronous recovery, but it should not be repurposed beyond its payment authority.

## 10. Existing queues, workers, and schedulers

### Search projection outbox

`apps/api/src/prisma/search-projection-queue.ts`, `apps/api/src/modules/search-admin/search-projection-sync.service.ts`, and `search-projection-sync.scheduler.ts` form the closest canonical pattern for P03:

- Projection rows are transactionally upserted inside mutating catalog transactions.
- One row per product is keyed by product ID, so repeated changes collapse and reset attempts/errors/enqueue time.
- The sweeper drains a bounded batch of 100, caps attempts at 5, and leaves failed rows inspectable.
- The scheduler uses transaction-scoped `pg_try_advisory_xact_lock` so only one worker performs a pass.
- The worker runs under explicit internal system context (`systemType: 'cron'`).
- `SEARCH_PROJECTION_SYNC_ENABLED` defaults to production-only, and the scheduler does not drain rows when the PostgreSQL search provider reads the system of record directly.

This is strong evidence for PostgreSQL transactional outbox suitability. It is not directly reusable for order notifications because it is product-keyed, collapse-oriented, and does not model recipient/channel/reminder deliveries.

### Order reservation expiry scheduler

The expiry scheduler is a durable scan over system-of-record reservation rows. It is bounded to 50 candidates per pass and uses guarded per-order cancellation rather than a cross-pass advisory lock. It is enabled by default only in production unless explicitly configured.

This is evidence that PostgreSQL due-time scans and guarded writes are already accepted in the repository. It is not a queue or notification worker.

### Payment reconciliation scheduler

Payment reconciliation is another bounded PostgreSQL/system-context worker using an advisory lock. It is payment-specific and must remain so.

### BullMQ evaluation

No general BullMQ order/notification implementation was found in current dev. Redis in deployment is `appendonly yes`, `maxmemory 128mb`, `noeviction`, with a 192 MB container memory limit, and it already supports correctness-critical payment idempotency and security counters (`deploy/docker-compose.deploy.yml:180-207`). This matches blueprint section 4: Redis is not spare queue capacity. BullMQ remains a future measured scaling decision only if separately budgeted; Release 1 should use PostgreSQL transactional event recording and replay protection.

## 11. Notification and mail facts

`apps/api/src/mail/mail.service.ts` is an outbound mail adapter, not a merchant notification system.

Current facts:

- Every send attempt is appended to `notification_events` with channel, template, recipient, queued/failed status, provider message reference, sanitized failure reason, correlation reference, and timestamp.
- Send failure does not propagate to the caller; callers inspect returned status.
- Providers are `log` for local development and `resend` when configured.
- Templates are limited to staff invite, tenant lifecycle, order confirmation, password reset, and email verification.
- There is no retry sweep, merchant inbox, push subscription, reminder/escalation system, read state, or operation when the merchant dashboard is closed.

RLS for `notification_events` grants insert/select only, preserving append-only behavior. It is global mail evidence and does not carry tenant routing or merchant inbox semantics. P04 therefore needs a new tenant-scoped inbox model rather than exposing this ledger as inbox history.

## 12. Prisma transaction and RLS plumbing

Prisma actor context is applied transaction-locally through `applyRlsContextVars` in `apps/api/src/prisma/auth-context.extension.ts`. Actor kinds include platform, tenant, customer, anonymous, public, and system. `AuthContextManager` uses AsyncLocalStorage and `withRlsTransaction`; transaction clients do not automatically pass back through the extension, so order code explicitly reapplies context inside transactions (`order.repository.ts:81-100`).

Internal system contexts are explicit, heavily logged, and should remain narrow. The test runtime role and DIGA runtime role are restricted; DIGA uses `spareparts_app_login`, not a superuser or bypass-RLS principal (`deploy/docker-compose.deploy.yml:68-72`).

RLS numbering note: dev currently jumps from `097-variant-availability-projection.sql` to `099-order-payment-collection-policies.sql`; `098-shipment-item-return-policies.sql` exists only in open PR #162. New Release 1 RLS files should use 100+ unless PR #162 merges first. The latest migration on dev is `20261222140000_compliance_content_hash_dedupe`.

## 13. Existing merchant dashboard and UI/UX input

Merchant dashboard inventory and fulfillment surfaces already use route-level operational workflows, tenant authorization, governed confirmation dialogs, audit/correlation references, degradation states, and mobile-responsive layout patterns. P02 should extend the existing inventory route rather than creating a separate POS route.

PR #161 contains a cross-application UI/UX assessment with route state coverage, defect register, shared component inventory, design tokens, workflow continuity recommendations, and prioritization. It is not merged. P06 must reconcile that branch before implementation and avoid duplicating or contradicting it.

## 14. CI/CD and DIGA current-state facts

Relevant existing assets:

- `.github/workflows/ci.yml` runs typecheck, lint, quality gates, and tests with PostgreSQL/Redis services and deterministic test-database provisioning.
- `.github/workflows/deploy-images.yml` is workflow-dispatch only, builds four amd64 images, treats immutable digests as deployment authority, and verifies runtime with ephemeral PostgreSQL/Redis, canonical migrations, and RLS.
- `deploy/diga-deploy` is a hardened pull-oriented deployment script. It verifies a root-owned trusted path, parses rather than sources configuration, keeps secrets off command lines, deploys only application services, verifies pre-deploy backups including an isolated PostgreSQL restore check, preserves migration approval manifests, and supports application-image rollback without touching the database.
- `deploy/docker-compose.deploy.yml` keeps PostgreSQL, Redis, and Elasticsearch on the internal network and deploys only the application edge/services through the normal profile.

This is a strong foundation for the CI/CD design workstream. Release 1 must design and test only disposable proof-of-concept automation; it must not activate deployment automation on DIGA.

## 15. P01 conclusions used by dependent tasks

1. PostgreSQL is the correct durable source for pilot order events and notification recovery.
2. Search projection and payment reconciliation prove transactional outbox, due scans, bounded batches, advisory locking, internal system context, and retry metadata are already compatible repository patterns.
3. Neither existing system is a merchant notification queue. P03 needs a purpose-bounded order-event outbox plus recipient/channel/reminder delivery state.
4. Order creation and order transitions are correct enqueue points because their business effects already commit transactionally.
5. Physical sales must be inventory-first operations. They must not create or mutate marketplace orders.
6. Inventory already has guarded stock effects and movement evidence but lacks operation-id idempotency, channel semantics, sale reversal linkage, and physical verification state.
7. Fulfillment is explicit and custody-aware. P05 must never create fulfillment implicitly.
8. PR #162 is unresolved release input. Inventory/RLS implementation must use 100+ or reconcile if it merges.
9. Redis should not receive durable pilot notification queues under the current 128 MB/noeviction/shared-security posture.
10. Real provider and device evidence is absent. Future reports must classify fake/sandbox/local evidence honestly.

## 16. Remaining P01 uncertainties

- Query timing evidence is limited by empty order/inventory tables in the local test database. It establishes plans and restricted-role execution, not production-scale latency.
- Real DIGA runtime metrics are not accessible from this workspace and were not assumed.
- PR #162 remains unmerged. Final failed-delivery behavior for Release 1 depends on whether it merges before or during implementation.
- Actual iPhone push behavior, SMS cost, and provider delivery behavior are unverified because credentials and real devices are unavailable.
