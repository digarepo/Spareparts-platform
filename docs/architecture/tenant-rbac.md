# Tenant RBAC and staff governance

## Industry alignment

Researched Amazon Seller Central, Shopify, and Flipkart Seller Hub (2026).
Common threads adopted here:

- **Owner as protected bootstrap identity** (Amazon primary user, Shopify
  store owner): full control, cannot be locked out. Implemented as the
  owner invariant: the last active owner can neither be disabled nor lose
  the owner role.
- **Predefined job-function roles** rather than blank-slate custom roles
  (Shopify Merchandiser/Support, Flipkart Operations/Catalog managers).
- **Two permission levels per resource** — `view:`/`act:` mirrors Amazon's
  View / View & Edit exactly.
- **Fraud-prevention split** (Flipkart): operations staff process orders
  and fulfillment but cannot mutate catalog content, pricing, or stock
  counts.
- **Email invitation with invitee-chosen credentials** — never shared
  passwords. Reuses the platform invitation-token boundary; only the link
  host differs (`MERCHANT_DASHBOARD_URL`).

## Taxonomy

Provisioned by `packages/db/ops/tenant-staff-roles.sql` (idempotent):

| Role                     | Powers                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| tenant_owner             | everything; protected bootstrap identity                                                    |
| tenant_admin             | same operational breadth; not protected                                                     |
| tenant_catalog_manager   | act:catalog, view:inventory; no collection permissions                                      |
| tenant_inventory_manager | act:inventory, view:catalog; no collection permissions                                      |
| tenant_operations        | act:orders, act:fulfillment, view:collections, act:collections; read-only catalog/inventory |
| tenant_finance           | view:payments, view:collections, view:orders (read-only)                                    |

All roles carry the personal profile grants and view:dashboard.

### Collection permissions (cash on delivery)

Three explicit codes govern COD collection lifecycle — recording is kept
separate from reversal because collecting cash and undoing financial
evidence carry different risk profiles:

- `view:collections` — read collection state on tenant orders.
- `act:collections` — record full cash collection (owner, admin, operations).
- `act:reverse-collections` — reverse a recorded collection as a governed
  record correction (owner and admin only). Reversal additionally requires
  step-up authentication: the actor's current password plus a fresh TOTP
  code when the account has an enabled MFA enrollment. A reversal corrects
  a wrongly-recorded record; it is never a customer refund, never erases
  delivery history, and never restores inventory.

#### Step-up authentication posture

Actors without an enabled MFA enrollment authenticate reversal with their
current password only. Password-only step-up is accepted for private
staging testing. **Production-readiness requirement (pending final policy
approval):** holding `act:reverse-collections` should require an enabled
MFA enrollment, mirroring the platform-side mandatory-MFA rule for `act:*`
permission holders. Until that policy is approved, the permission grant
itself is the only barrier for unenrolled actors.

#### Collection eligibility semantics

Collection represents the merchant's attestation that cash was physically
received; the system cannot observe the cash itself, so eligibility is a
process control rather than physical proof. Recording opens once the order
is fully `shipped`, which is the earliest point every ordered unit has left
the merchant's custody — collecting earlier would attest cash against goods
the customer cannot yet have received. Delivery confirmation, shipment
delivery, and customer pickup evidence remain independent of collection:
none of them records payment, and collection never unblocks or alters them.
Order completion is the only gated consumer: a cash-obligation order cannot
reach `completed` without an active recorded collection, and reversal after
completion reopens the obligation without touching operational completion.
There is no circular dependency — collection depends only on order status,
completion depends on collection, and no delivery artifact depends on
either.

## Permission identity

`Permission` is keyed composite `(code, scopeCode)` so the same code exists
independently per scope. Enforcement always matches both — a tenant grant
can never satisfy a platform check or vice versa (migration
`20261201130000_permission_scope_composite`).

## Enforcement boundary

- `@RequiresPermission(code)` + `PermissionsGuard` on tenant commerce
  endpoints: `act:inventory` on `/inventory/adjust` and the physical
  inventory mutations (`/inventory/physical-sales*`, `/inventory/stock-counts`);
  `act:fulfillment` on fulfillment/shipment mutations; `view:orders` on
  `/orders/tenant/*`.
- Guards run before interceptors, so the guard binds its grant lookup with
  `AuthContextManager.withContext` explicitly. PrismaPromises are lazy and
  execute where awaited — ambient context is never sufficient inside guards.
- `/inventory/reserve` deliberately unenforced for now: reservations are a
  checkout-domain concern and must move behind an internal service boundary
  before enforcement.

## Owner bootstrap

Tenant accounts cannot self-register. Chain: platform operations
(`act:tenants`) invites the first owner into a tenant at provisioning time
(`POST /tenant/staff` with explicit tenantId); the owner then invites the
rest of the team under tenant `act:staff`.

## Deferred

- Service-provider/agency time-boxed access (Amazon 365-day precedent)
- Per-location or per-resource narrowing (Shopify B2B locations precedent)
- Tenant-facing audit explorer surface (events are already recorded in
  staff_governance_events and auth_events)
- `/inventory/reserve` internal service boundary
