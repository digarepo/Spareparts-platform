# Phase 12 Storefront Purchase Journey — Completion Record

## Integrated baseline

The stabilized storefront purchase-journey lineage is carried by
`foundation/commerce-integration-stable`. The branch contains, in order:

1. commerce/API/IAM reconciliation and repository stabilization;
2. server-backed multi-tenant purchase journey (`5bf2729`);
3. inventory-backed checkout hardening (`e8ffe27`);
4. inventory checkout isolation policies (`6d34c54`).

`dev` has not been merged or rewritten, and no branch has been pushed.

## Delivered purchase behavior

- Guest possession sessions mint and resolve opaque cart-session tokens.
- The server cart is authoritative; client cart state is synchronized as intent.
- Marketplace carts are grouped by seller tenant, with tenant attribution derived server-side.
- Validation reports price drift, unavailable lines, and sellable-stock insufficiency without mutating snapshots.
- Checkout converts every non-empty active cart into one order per seller tenant.
- Conversion is transactional and inventory-backed:
  - available quantity is enforced as `on_hand - reserved - allocated`;
  - order items link to active inventory reservations;
  - reservation stock movements are written in the same transaction;
  - insufficient stock rolls back the complete conversion;
  - competing checkouts cannot oversell the same stock row.
- Cancellation releases active reservations atomically and writes release movements.
- Client idempotency keys are scoped per tenant cart; failed conversions may be retried without weakening duplicate protection.
- The former pre-checkout reservation endpoint was removed because it reported success without reserving inventory.

## Security and tenancy boundary

`packages/db/rls/054-inventory-checkout-policies.sql` enables and forces RLS on inventory tables.

- Tenant actors operate only on inventory rows in their tenant context.
- Platform actors receive read-only inventory visibility.
- Customers can read or update inventory rows only when the same variant is present in their own cart or resulting order.
- Inventory allocations remain fulfillment operations and are not customer-writable.
- Audit events remain tenant/platform-readable operational evidence.

The guest checkout e2e now runs the API through the restricted application role while fixture setup uses the privileged migration role. It verifies both successful customer-mediated checkout and denial of cross-customer inventory access/update.

## Persistent verification coverage

- `apps/api/e2e/checkout-journey.e2e.spec.ts`
  - guest session → server cart sync → validation → bulk checkout;
  - inventory reservation linkage and reserved quantity;
  - explicit price/stock drift reporting without cart mutation;
  - restricted-role cross-customer inventory isolation.
- `apps/api/src/modules/orders/tests/order-inventory.integration.spec.ts`
  - successful backed conversion;
  - insufficient-stock rollback;
  - concurrent oversell prevention;
  - cancellation release.
- `apps/api/src/modules/carts/tests/carts.integration.spec.ts`
  - server-derived tenant attribution;
  - line-level rejection outcomes;
  - real-inventory drift validation;
  - guest possession and cart possession boundaries.

## Verification command

Use the disposable PostgreSQL/Redis services and run:

```sh
TEST_DATABASE_URL='postgresql://test_spareparts:test_spareparts@localhost:5544/test_spareparts' \
DATABASE_URL='postgresql://spareparts:spareparts@localhost:5544/test_spareparts' \
SEED_DATABASE_URL='postgresql://spareparts:spareparts@localhost:5544/test_spareparts' \
REDIS_HOST=localhost REDIS_PORT=6388 \
npx nx run-many -t typecheck,test,build --all --skip-nx-cache
npm run format:check
npm run lint
```

Latest recorded result: Nx typecheck/test/build passed for all seven projects; Prettier passed; ESLint exited zero with pre-existing warnings only.

## Remaining Phase 12 gaps

Phase 12 is not yet MVP-complete under the authoritative README because payment attempts and safe payment-failure recovery are not implemented. SSR/SEO, search degradation, and optional account-surface smoke evidence also remain to be consolidated.

## Next-phase entry point

The next build should start from `feat/payment-attempt-integration`, cut from the updated `foundation/commerce-integration-stable` branch. Initial scope:

1. reconcile the Phase 6 payment contracts/scaffold;
2. add payment intent/attempt persistence and RLS;
3. initiate payment after order commitment without treating payment failure as order cancellation;
4. expose safe retry/failure recovery in checkout;
5. implement STOREUI12-203 and the payment/order failure matrix.
