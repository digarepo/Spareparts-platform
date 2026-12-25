# P02: Physical store sales and stock accuracy

Status date: 2026-12-24
Blueprint: `docs/architecture/blueprints/lemekina-blueprint-v1.0.md` section P02
Evidence class: implemented and locally tested. Nothing is deployed to staging, production, or DIGA.

## Implemented scope

- Merchant inventory rows expose governed `Record in-store sale` and `Record stock count` actions.
- Sale recording supports the existing inventory product/SKU search and variant row selection, quantity, walk-in channel, optional counter reference, available-after-sale preview, explicit confirmation, and recent variant-scoped movement history.
- Physical sales are inventory movements only. They do not create or mutate marketplace orders, carts, payments, commissions, reviews, invoices, POS tender state, or fulfillment.
- Client retry identity is a ULID operation ID. The server canonicalizes and fingerprints the operation payload; exact replay returns the original effect, while conflicting reuse is rejected.
- Sale stock deduction, movement evidence, and inventory audit evidence commit in one RLS-bound transaction. Inventory rows are locked and the quantity update retains the `on_hand - reserved - allocated >= quantity` guard.
- Correction uses a linked exact-compensation `physical_sale_reversal` movement. The original movement remains visible, double reversal is rejected, and reversal retry has the same operation-id semantics.
- Stock counts are append-only verification evidence. They do not mutate `inventory_items` or `updatedAt`; discrepancy and committed shortfall are derived from the locked inventory snapshot.
- The inventory list projects latest physical verification separately from software `updatedAt` and surfaces count discrepancies/shortfalls. Count uncertainty can lead to the existing stock adjustment or not-sellable governed workflows. Physical sale/count history reads require a variant selector so bounded indexed lookups are the only exposed history access pattern.
- Offline and network failures are rendered as unconfirmed outcomes with explicit retry guidance; success is shown only from a parsed successful server response.

## Data and authorization boundary

- Migration `20261224100000_physical_inventory_sales_counts` adds physical movement evidence columns, the reversal self-link, and `inventory_stock_counts`.
- Migration `20261224103000_physical_inventory_count_index_correction` renames the over-length PostgreSQL index identifier created by the first local iteration so the database matches the Prisma schema identifier.
- Migration `20261224110000_tenant_scoped_physical_operation_identity` scopes movement operation-ID uniqueness to `(tenant_id, operation_id)`. Operation identity is tenant evidence, not a cross-tenant namespace.
- Migration `20261224130000_physical_inventory_count_latest_index` replaces the first count-history index with `(tenant_id, catalog_variant_id, created_at, id)` so newest-count lookup can use one indexed row per page variant without sorting append-only history.
- RLS `100-physical-inventory-evidence-policies.sql` enables tenant/platform read boundaries for count evidence and database guards for movement/count consistency, actor evidence, exact reversal compensation, and append-only correction evidence.
- RLS 100 also narrows the pre-existing customer stock-movement policies: customers keep access to ordinary checkout movements for their own cart/order intent, but `physical_sale` and `physical_sale_reversal` rows are merchant operational evidence and are neither customer-selectable nor customer-insertable.
- Tenant mutations require tenant-scoped `act:inventory`; reads require tenant-scoped `view:inventory`. Tenant and staff identity are server-derived. No customer endpoint or cross-tenant access exists.
- The stock-count table is writable only through insert at the application-role privilege boundary. Database triggers also reject direct update/delete attempts outside the application path.
- Existing tenant roles already grant the reused inventory permissions; no RBAC provisioning change was required.

## Acceptance evidence matrix

| Blueprint scenario                                        | Local evidence                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 15 on hand, 1 reserved, 0 allocated; sell 2; reverse once | `physical-inventory.integration.spec.ts` verifies 13/1/0/12 after sale and restoration to 15/1/0/14 available after exactly one linked reversal.                                                       |
| Race walk-in and online checkout for final unit           | Integration test races `recordPhysicalSale` with `createOrderFromCart`; exactly one side succeeds and available quantity never becomes negative.                                                       |
| Repeated timed-out submission                             | Service integration and HTTP e2e exact replays return `duplicate=true`, the original movement, and no second quantity effect. Concurrent identical retries converge to one movement.                   |
| Conflicting operation reuse                               | Service integration and HTTP e2e reject same operation ID with changed payload using conflict responses.                                                                                               |
| Unauthorized and cross-tenant denial                      | HTTP e2e verifies 401 unauthenticated, 403 viewer mutation, empty cross-tenant history, and 404 cross-tenant reversal. Integration verifies cross-tenant mutation attempts leave no movement evidence. |
| Offline/client failure never displays false success       | Browser e2e puts Chromium offline, submits, verifies `Sale not confirmed` and absence of success copy, then retries the same operation online successfully.                                            |
| Reserved/allocated stock protected                        | Sale availability guard deducts only `onHand - reserved - allocated`; integration covers the 15/1/0 blueprint case and the final-unit checkout race.                                                   |
| Reservation shortfalls visible and never erased           | Count integration verifies committed shortfall calculation without changing reserved/allocated quantities; browser e2e exposes the count uncertainty workflow.                                         |
| Database guard bypass resistance                          | Integration verifies direct non-exact reversal, nonphysical operation evidence, mismatched variant/tenant evidence, physical movement rewrite/delete, and stock-count rewrite/delete all reject.       |
| Customer visibility boundary                              | Restricted-role integration proves a customer with cart/order intent can still see the ordinary checkout movement but cannot select or insert physical-sale movement evidence.                         |

## Verification evidence

Focused and broad local verification on this branch:

| Command or check                                                                                                                                                                                                                                                                                          | Result                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `npx nx run @spareparts/contracts:test -- --run src/inventory/physical-inventory.spec.ts`                                                                                                                                                                                                                 | exit 0; 8/8 tests passed                                                                                                              |
| `npx nx run @spareparts/contracts:test --skip-nx-cache`                                                                                                                                                                                                                                                   | exit 0; 13 files, 121/121 tests passed                                                                                                |
| `npx nx run @spareparts/merchant-dashboard:test -- --run app/lib/api/client.spec.ts app/lib/inventory/inventory.spec.ts app/components/inventory/inventory-list-table.spec.tsx app/components/inventory/physical-inventory-panels.spec.tsx app/components/inventory/physical-inventory-workflows.spec.ts` | exit 0; 5 files, 35/35 tests passed                                                                                                   |
| `npx nx run @spareparts/api:test --skip-nx-cache -- --run src/modules/inventory/tests/physical-inventory.controller.spec.ts src/modules/inventory/tests/physical-inventory.integration.spec.ts e2e/physical-inventory.e2e.spec.ts`                                                                        | exit 0; 3 files, 19/19 tests passed                                                                                                   |
| `npx nx run @spareparts/merchant-dashboard:test --skip-nx-cache`                                                                                                                                                                                                                                          | exit 0; 37 files, 222/222 tests passed                                                                                                |
| `npx nx run @spareparts/api:test --skip-nx-cache`                                                                                                                                                                                                                                                         | exit 0; 107 files, 977/977 tests passed                                                                                               |
| `npx nx run-many -t typecheck,build -p @spareparts/api @spareparts/merchant-dashboard @spareparts/contracts @spareparts/db @spareparts/ui --skip-nx-cache`                                                                                                                                                | exit 0; 17 dependent typecheck/build tasks passed                                                                                     |
| `E2E_API_BASE=http://127.0.0.1:3200 E2E_MERCHANT_BASE=http://127.0.0.1:3202 npx playwright test merchant/physical-inventory.spec.ts --project=merchant`                                                                                                                                                   | exit 0; 1/1 browser test passed in Chromium against this branch's API and merchant dashboard                                          |
| Targeted ESLint over every changed TypeScript/TSX file                                                                                                                                                                                                                                                    | exit 0; 0 errors and 248 warning-level JSDoc/style findings. The repository rule set treats these findings as warnings.               |
| Root `npm run lint` with `NODE_OPTIONS=--max-old-space-size=8192`                                                                                                                                                                                                                                         | exit 0; 0 errors and 5625 warning-level findings. The default Node heap was insufficient for repository-wide type-aware lint locally. |
| `git diff --check`                                                                                                                                                                                                                                                                                        | exit 0                                                                                                                                |
| `DATABASE_URL=...spareparts_dev npx prisma migrate deploy`                                                                                                                                                                                                                                                | exit 0; no pending migrations after local schema reconciliation                                                                       |
| `DATABASE_URL=...test_spareparts npx prisma migrate deploy`                                                                                                                                                                                                                                               | exit 0; all P02 migrations applied successfully                                                                                       |
| Fresh local shadow-database diff from the ordered migration chain to `packages/db/prisma/schema.prisma`                                                                                                                                                                                                   | no physical-inventory diff; remaining index-only diff is unrelated pre-existing drift documented below                                |

Browser-test infrastructure note: default ports 3000 through 3002 were occupied by user-owned processes from another local worktree. The passing browser evidence therefore used manually started branch servers on ports 3200 and 3202 (`PORT=3200 npx nx run @spareparts/api:dev` and `VITE_API_PROXY_TARGET=http://127.0.0.1:3200 npx nx run @spareparts/merchant-dashboard:dev -- --port 3202`). The committed Playwright configuration was not modified; the spec and merchant session helper explicitly honor the two `E2E_*_BASE` values above. Early attempts before strict-selector correction are not counted as evidence.

Local schema-drift note: a fresh shadow database replayed the ordered Prisma migration chain and compared it with the schema. No physical-inventory difference remained. The residual diff is limited to unrelated index names/presence (`customer_vehicles_account_vehicle_year_key`, `fitment_edges_product_vehicle_kind_scope_key`, `carts_customer_id_tenant_id_idx`, and several pre-existing index renames). That drift is outside P02, was not silently corrected, and needs separate triage. The temporary shadow database/config used for the diff were removed. Long-lived local databases may also contain objects associated with the still-open failed-delivery custody PR #162; those unrelated objects were not modified.

## Security review outcomes

The pre-commit differential security review traced the HTTP boundary, tenant authorization, browser retry identity, raw SQL, direct restricted-role behavior, migration chain, and effective RLS policy chain. Four concrete issues were corrected before final verification:

1. The pre-existing customer cart/order-intent stock-movement policies would have exposed or accepted physical-operation movement rows even though no customer API exists. RLS 100 now recreates those policies with physical reason codes excluded, and restricted-role integration covers both the positive ordinary-checkout boundary and the negative physical-evidence boundary.
2. Every HTTP 409 was initially treated by the browser as an operation-identity conflict. Operation evidence conflicts now carry safe machine-readable `details.reason='operation_id_conflict'`; stock-state conflicts such as insufficient available stock remain retryable with the same operation identity.
3. The merchant API client did not unwrap the canonical API error envelope, so machine-readable details and authored conflict reasons were inaccessible to the browser client. It now normalizes canonical envelope code, message, details, and correlation evidence without logging payload details.
4. Physical sale/count history was initially optionally unfiltered even though the operational indexes are variant-ordered. History now requires a catalog variant end to end, keeping exposed reads on bounded indexed access paths; a future cross-catalog feed needs a separately designed read model.

No exploited or deployed vulnerability is claimed: these defects were caught in the unmerged branch before release. The manual OWASP review found no remaining confirmed exploitable issue in this diff; no external static-analysis result is claimed.

## Restricted-role query evidence

Local test database: `test_spareparts` on PostgreSQL port 5434. Runtime principal: restricted `test_spareparts`. The measurement transaction inserted 1,000 target physical-sale movements, 50,000 newer stock movements for another tenant, and 30,000 target stock counts across two variants, ran `ANALYZE`, measured with `EXPLAIN (ANALYZE, TIMING OFF, BUFFERS)`, and rolled everything back. This is synthetic index-shape evidence, not a production latency service-level objective.

Each query ran in the same transaction with transaction-local `app.actor_kind='tenant'`, tenant, and account GUCs. Timings below are three execution runs after planning.

| Query surface                                       | Rows returned |   Execution ms runs | Plan evidence                                                                                                                              |
| --------------------------------------------------- | ------------: | ------------------: | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Physical sale history for tenant+variant, newest 20 |            21 | 0.107, 0.074, 0.097 | Backward index scan on `stock_movements_tenant_id_catalog_variant_id_created_at_idx` despite 50,000 newer rows belonging to another tenant |
| Stock-count history for tenant+variant, newest 5    |             6 | 0.127, 0.233, 0.106 | Backward index scan on `inventory_stock_counts_tenant_variant_created_id_idx`                                                              |
| Latest stock-count projection for two page variants |             2 | 0.075, 0.054, 0.045 | Nested-loop lateral lookup; one backward indexed row per variant on `inventory_stock_counts_tenant_variant_created_id_idx`                 |

The initial `DISTINCT ON` latest-count projection scanned and sorted 30,000 synthetic count rows in approximately 20 ms for only two variants. The lateral query and four-column index reduced the same synthetic lookup to approximately 0.05 ms and, more importantly, removed the unbounded sort of append-only count history.

## Rollout and recovery

1. Apply canonical Prisma migrations through the approved migration process before or with the application release. Do not bypass migration approval.
2. Apply ordered RLS files through the existing deployment provisioning path. RLS 100 must be present in every environment before the restricted runtime role uses these endpoints.
3. No new environment variable, permission, queue, Redis capacity, or infrastructure change is required.
4. Roll back the application first if needed. The additive columns, table, indexes, and RLS guards can remain unused. Existing physical evidence is never deleted or rewritten.
5. If a deployment has already applied only part of this unmerged branch during local validation, the later index-correction, tenant-scoped operation identity, and latest-count index migrations are additive and converge the database without rebuilding evidence tables.

## Known limits

- Only immediate walk-in sales are supported. Telephone orders awaiting collection are intentionally not final physical sales and require the existing reservation/order workflows.
- Stock counts record verification evidence and shortfall visibility; they do not automatically adjust quantity or erase buyer commitments.
- Physical verification history is bounded operational evidence, not accounting or fiscal inventory valuation.
- Sale and count history APIs are intentionally variant-scoped. A cross-catalog global physical-movement feed is not part of Release 1 and would require a separately designed read model/indexing decision.
- Browser evidence is Chromium-only local evidence. No staging, real-device, or merchant acceptance claim is made.
