# Phase 7 Fulfillment & Delivery — Completion Record

## Scope and integration state

This record covers the Phase 7 fulfillment/delivery implementation on local
branch `feat/phase-07-fulfillment-delivery`, cut from local `dev` after the
temporary Phase 6 payment closure.

The phase implements the authoritative internal fulfillment, shipment,
tracking, and delivery-confirmation foundation. It does **not** integrate a
real shipping carrier API. Carrier identity, carrier-owned tracking references,
and system-actor RLS boundaries are now explicit so carrier adapters can be
added later without redefining logistics state.

## Contracts

`packages/contracts/src/fulfillment-delivery` now defines the grouped contract
module required by the Phase 7 task documents:

- ULID identifier schemas for fulfillments, fulfillment items, shipments,
  shipment items, tracking events, delivery confirmations, orders, order items,
  and tenants;
- closed fulfillment states:
  `created`, `processing`, `packed`, `dispatched`, `completed`, `cancelled`;
- closed shipment states:
  `created`, `handed_to_carrier`, `in_transit`, `out_for_delivery`, `delivered`,
  `failed`;
- explicit transition validators for both state machines;
- bounded positive-quantity schemas;
- fulfillment creation and transition requests;
- shipment creation and transition requests;
- tenant/platform-safe fulfillment and shipment views with append-only status
  history;
- append-only tracking-event requests and views;
- immutable delivery-confirmation requests and views;
- customer/tenant/platform-safe shipment tracking timeline responses.

The package barrel exports the module as both part of the root contract surface
and the explicit `@spareparts/contracts/fulfillment-delivery` subpath.

Contracts intentionally reference orders, order lines, tenants, and shipments
without embedding payment state, order pricing, inventory balances, or customer
personal data.

## Framework-independent domain logic

`domains/fulfillment` now contains framework-agnostic logistics logic for:

- bounded partial fulfillment composition;
- cumulative fulfillment quantity validation against immutable order lines;
- fulfillment transition validation and audit-fact construction;
- bounded split-shipment composition;
- cumulative shipment quantity validation against fulfilled quantities;
- shipment transition validation and audit-fact construction;
- observational tracking-event fact construction;
- delivery-confirmation permission rules;
- structural fulfillment/shipment consistency validation.

The consistency validator is read-only and reports structural violations rather
than repairing or redefining logistics state.

## Persistence and constraints

Migration `20261127140000_add_fulfillment_delivery_schema` adds:

- `fulfillments`;
- `fulfillment_items`;
- `fulfillment_status_history`;
- `shipments`;
- `shipment_items`;
- `shipment_status_history`;
- `tracking_events`;
- `delivery_confirmations`.

Important constraints and indexes include:

- tenant/status and tenant/order fulfillment indexes;
- unique fulfillment order-line composition per fulfillment;
- tenant/fulfillment shipment indexes;
- carrier/tracking observability indexes;
- unique shipment composition per fulfillment item;
- shipment tracking time indexes;
- one delivery confirmation per shipment;
- positive item quantities;
- closed fulfillment, shipment, and tracking status/type sets;
- non-empty carrier identity;
- foreign keys from fulfillment to order, fulfillment items to immutable order
  lines, shipment to fulfillment, shipment items to fulfillment items, tracking
  to shipment, and delivery confirmation to shipment.

Prisma schema validation passes. The disposable test database applied the new
migration successfully. Schema drift verification reports only the pre-existing
unmanaged `supervisor_access_log` table already documented in earlier phases;
no fulfillment/delivery drift remains.

## Database integrity and RLS

`packages/db/rls/060-fulfillment-delivery-policies.sql` enables and forces RLS
on every fulfillment/delivery table and applies the required actor boundaries:

- tenants can operate only inside their own tenant scope;
- customers receive read-only tracking/delivery visibility derived from order
  ownership;
- platform actors can observe across tenants but cannot perform tenant
  logistics writes;
- system actors retain controlled internal automation access for future carrier
  or workflow integrations.

The file is idempotent and was applied successfully twice.

Database guard triggers enforce rules that must not depend only on application
code:

- fulfillment tenant/order references are immutable;
- shipment fulfillment/tenant/carrier references are immutable;
- assigned tracking numbers and shipping services cannot be rewritten;
- new fulfillment/shipment records start in their explicit initial states;
- illegal fulfillment and shipment transitions are rejected;
- fulfillment items must belong to the fulfillment order and tenant;
- cumulative non-cancelled fulfillment cannot exceed ordered quantity;
- shipment items must belong to the shipment fulfillment and tenant;
- cumulative non-failed shipment quantity cannot exceed fulfilled quantity;
- delivery confirmation requires explicit delivered shipment state;
- item composition, status history, tracking events, and delivery confirmation
  are append-only/immutable.

Cumulative quantity checks use transaction-scoped advisory locks on the stable
order-line or fulfillment-item identifiers. This avoids incorrect `FOR UPDATE`
interaction with RLS while still serializing concurrent partial-composition
checks.

## Inventory boundary

Fulfillment creation consumes existing checkout/order reservations into durable
inventory allocations inside the same atomic transaction:

- reserved quantity decreases;
- allocated quantity increases;
- on-hand quantity is never mutated by fulfillment;
- allocation rows reference the fulfillment item they serve;
- fully consumed reservations become `converted`;
- insufficient or inactive reservations reject fulfillment creation.

Cancelling a pre-shipment fulfillment executes a compensating allocation
reversal:

- allocation rows are marked `reversedAt`;
- allocated quantity decreases;
- for a still-active order obligation, quantity returns to the reservation so a
  replacement fulfillment can be created;
- for an independently cancelled order, quantity leaves allocated state without
  resurrecting the reservation.

This preserves the blueprint boundary: inventory describes capacity,
fulfillment describes execution, and fulfillment never decrements on-hand stock.

## API boundary

The exact tenant operational endpoints required by the Phase 7 API tasks are
implemented:

```text
POST  /fulfillments
GET   /fulfillments
GET   /fulfillments/:id
PATCH /fulfillments/:id/status

POST  /shipments
GET   /shipments
GET   /shipments/:id
PATCH /shipments/:id/status

POST  /shipments/:id/tracking-events
GET   /shipments/:id/tracking
POST  /shipments/:id/delivery-confirmation
```

Authorization semantics:

- mutation endpoints require tenant scope;
- tenant/platform read endpoints use `AuthGuard` and `ScopesGuard`;
- the shared tracking read accepts customer, tenant, or platform context through
  `LogisticsActorContextGuard`;
- customers may use either a customer JWT or their guest cart-session
  possession token;
- RLS remains the final isolation boundary even if application authorization is
  misused.

Shipment creation is permitted only after fulfillment reaches `packed` (or is
already `dispatched`), preserving the mandatory separation between preparation
and transport execution.

Durable audit evidence is embedded in the operational model:

- fulfillment creation and transitions append fulfillment status history with
  actor, actor type, reason, and timestamp;
- shipment creation and transitions append shipment status history with the
  same evidence;
- tracking events record the actor and recording timestamp;
- delivery confirmation records the actor and creation timestamp.

## Persistent verification coverage

`apps/api/src/modules/fulfillment/tests/fulfillment-domain.spec.ts` covers:

- partial fulfillment composition;
- cumulative over-fulfillment rejection;
- unknown fulfillment lines;
- split-shipment bounds;
- fulfillment and shipment state-machine rejection;
- tracking's observational semantics;
- delivery-confirmation immutability requirements;
- cross-fulfillment shipment consistency detection.

`apps/api/e2e/fulfillment-delivery.e2e.spec.ts` covers the real database/RLS
lifecycle:

- checkout-created order and inventory reservation fixture;
- tenant fulfillment creation;
- reservation-to-allocation conversion without on-hand mutation;
- explicit fulfillment transitions;
- shipment creation from packed fulfillment;
- illegal direct shipment-to-delivered rejection;
- explicit transport transitions;
- append-only tracking;
- rejection of delivery confirmation before delivered state;
- successful immutable delivery confirmation;
- duplicate confirmation rejection;
- direct database update rejection for tracking events and delivery
  confirmation;
- customer tracking visibility through the original cart session;
- unrelated customer denial;
- cross-tenant shipment denial;
- platform read observability;
- platform mutation denial;
- cumulative partial fulfillment bounds;
- full reservation conversion;
- cancelled fulfillment allocation compensation;
- replacement fulfillment after cancellation.

Final targeted result:

```text
fulfillment domain + e2e: 8/8 tests passed
```

## Final verification results

The final branch state passed:

- uncached Nx typecheck/test/build for all 7 projects;
- API production build and build-artifact verification;
- Prisma schema validation;
- migration application on the disposable PostgreSQL test database;
- idempotent fulfillment RLS application twice;
- root ESLint with zero errors (pre-existing warnings remain);
- lint tooling regression suite: 15/15 passed;
- full Prettier check;
- `git diff --check`.

## Explicit boundaries and follow-up work

1. **No real carrier integration yet.** This phase intentionally implements the
   internal carrier/tracking model and integration-ready boundaries. Real
   shipping-company APIs require provider-specific credentials, webhook/signature
   contracts, reconciliation semantics, and sandbox documentation.
2. **No fulfillment-triggered escrow automation.** Payment escrow authority
   remains payment/platform scope. Automatically releasing escrow from delivery
   facts needs an explicit cross-domain event or reconciliation design and must
   not embed payment state inside fulfillment. This should be a deliberate
   payment/fulfillment integration follow-up.
3. **No merchant or customer UI.** Phase 7 is backend/domain/database scope.
   Merchant fulfillment surfaces and customer tracking presentation belong to
   later UI phases.
4. **No automatic carrier webhook ingestion.** `system` database access and
   stable shipment/tracking identity are ready, but no provider-specific webhook
   endpoint exists yet.
5. **Order lifecycle is not rewritten.** Shipment and delivery do not mutate
   order status or payment meaning. Any future order-projection update must be
   explicit and event/reconciliation driven.
