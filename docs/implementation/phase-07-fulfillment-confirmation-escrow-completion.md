# Phase 7 Follow-up: Pickup, Buyer Confirmation, and Escrow Automation Completion

## Status

**Completed locally** on branch `feat/fulfillment-confirmation-escrow` and merged into `dev` only after final verification.

This follow-up closes the operational gap between Phase 7 logistics and Phase 6 escrow:
delivery/pickup can now produce explicit buyer receipt evidence, and that evidence can
release the correct per-order escrow through platform policy rather than tenant financial control.

## Implemented boundaries

### 1. Explicit fulfillment methods

`fulfillments.fulfillment_method` is immutable and currently supports:

- `carrier_delivery` — the existing shipment/carrier lifecycle;
- `in_store_pickup` — shipmentless tenant handover lifecycle.

Pickup transitions are method-aware:

```text
created -> processing -> packed -> ready_for_pickup -> completed
```

Carrier delivery remains:

```text
created -> processing -> packed -> dispatched -> completed
```

Cancellation remains explicit and compensating while operationally permitted. Shipments are
rejected for pickup fulfillments at both the application and database-trigger boundaries.

### 2. Carrier-adapter-ready logistics model

No delivery company is hard-coded. Carrier identity, tracking number, service, shipment state,
tracking events, and proof of delivery remain provider-neutral. `domains/fulfillment` now includes
a narrow `CarrierAdapterPort` describing the future integration seam for real carriers:

- optional carrier shipment creation;
- optional webhook signature verification;
- optional normalized tracking-event ingestion;
- explicit adapter capabilities.

Manual carrier shipments remain valid without any carrier API. Future adapters can implement the
port behind server-controlled configuration without changing order, fulfillment, escrow, or customer
tracking semantics.

### 3. Immutable buyer receipt confirmation

New table: `buyer_receipt_confirmations`

One immutable confirmation exists per order. It records:

- order id;
- tenant id;
- customer id, including synthetic guest customer ids;
- optional customer note;
- confirmation timestamp.

RLS permits:

- customer insert/select only for the owning customer context;
- tenant read-only visibility in its own tenant;
- platform read-only supervisory visibility;
- system-mediated internal writes/reads.

Database triggers validate order ownership and forbid update/delete.

### 4. Dual-evidence escrow policy

Escrow is **not** released merely because a tenant says delivery/pickup happened, and tenants never
invoke payment resolution directly.

The policy requires:

1. complete tenant operational evidence:
   - carrier quantities must be in delivered shipments with immutable delivery confirmations;
   - pickup quantities must belong to completed pickup fulfillments;
   - every order line must be fully fulfilled and operationally handed over;
2. explicit buyer receipt confirmation.

Only then does the system invoke the existing platform-governed escrow resolution use case with:

```text
reason = fulfillment_completed
idempotencyKey = buyer-receipt-<confirmation-id>
```

The escalation path remains available through the existing platform manual-resolution endpoints.

### 5. Crash-safe escrow reconciliation

`PaymentReconciliationService` now sweeps unresolved escrow controls whose orders already have
immutable buyer receipt confirmations. If the process crashes after writing the confirmation but
before escrow resolution, the next manual/scheduled reconciliation pass completes the same idempotent
release instead of stranding funds indefinitely.

### 6. Order-level tracking/read endpoints

New customer/tenant/platform endpoints:

```text
GET /orders/:orderId/tracking
GET /orders/:orderId/receipt-confirmation
POST /orders/:orderId/receipt-confirmation
```

The tracking endpoint returns customer-safe order-level evidence:

- fulfillment method/status summaries;
- shipments, carrier/tracking references, and statuses;
- append-only tracking events;
- immutable delivery confirmation;
- buyer receipt confirmation when present.

Customers can use guest cart-session possession or customer authentication. Tenants are restricted
to their own tenant evidence. Platform receives read-only supervisory visibility.

## Database changes

Migrations:

- `20261127150000_add_pickup_buyer_receipt_confirmation`
- `20261127151000_update_fulfillment_method_constraints`

RLS:

- `packages/db/rls/061-pickup-buyer-receipt-policies.sql`

The RLS file also replaces the Phase 7 method-unaware fulfillment/shipment guard functions with
method-aware versions and adds a system-select policy for order items used only by controlled
receipt evaluation.

## Verification evidence

Targeted verification performed before documentation:

- fulfillment domain + e2e: **10/10 passed**;
- payment reconciliation escrow-recovery test: passed;
- existing payment reconciliation suite: **7/7 passed** before the added recovery case;
- fulfillment/delivery contracts: **6/6 passed**;
- API typecheck: passed;
- fresh database bootstrap: all migrations applied and all RLS files executed in lexical order;
- `buyer_receipt_confirmations` policy count on fresh bootstrap: 5;
- temporary bootstrap database was dropped after verification.

Final verification on the completed branch:

- uncached workspace typecheck/build for all seven projects: passed;
- uncached API test run with the disposable PostgreSQL/Redis environment: **255/255 passed**;
- dependency test runs in that verification: contracts **39/39 passed**, db **31/31 passed**;
- fulfillment domain + e2e targeted tests: **10/10 passed**;
- payment reconciliation targeted suite, including escrow recovery: passed;
- root ESLint: exit zero with **0 errors**; the repository-wide warning baseline remains pre-existing;
- lint tooling regression suite: **15/15 passed**;
- Prettier check over changed supported files: passed;
- `git diff --check`: passed;
- local development database migration/RLS deployment: passed.

The API Vitest configuration now uses a finite 15-second test timeout because these real HTTP,
database, and RLS end-to-end workflows can exceed the 5-second default while an uncached workspace
build is running concurrently. Test execution remains serialized because fixture cleanup is global
within the disposable test database.

## Local development database deployment

The two migrations and `061-pickup-buyer-receipt-policies.sql` were applied to the configured local
development database on port `5434` after a full `pg_dump` backup. Verification showed:

- migration status up to date;
- `fulfillments.fulfillment_method` present;
- method/status closed-set constraints present;
- `buyer_receipt_confirmations` present with RLS enabled and forced;
- five receipt-confirmation policies present;
- insert-integrity and immutability triggers present.

## Remaining boundaries

- No real carrier adapter is implemented yet; the port and provider-neutral shipment model are ready.
- Merchant fulfillment UI and customer tracking UI remain frontend follow-up work. The backend read
  models and confirmation endpoint required by those surfaces now exist.
- Escrow release automation covers the normal tenant-handover plus buyer-receipt path. Disputes,
  damaged goods, partial refunds, and operational exceptions remain platform/manual-resolution
  follow-up work.
