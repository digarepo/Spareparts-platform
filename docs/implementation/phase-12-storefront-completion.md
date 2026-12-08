# Phase 12 Storefront Purchase Journey — Completion Record

## Integrated baseline

The stabilized storefront purchase-journey lineage was carried by
`foundation/commerce-integration-stable` and is now integrated into local `dev`
through `3d68e63 Merge branch 'foundation/commerce-integration-stable' into dev`.
The branch contains, in order:

1. commerce/API/IAM reconciliation and repository stabilization;
2. server-backed multi-tenant purchase journey (`5bf2729`);
3. inventory-backed checkout hardening (`e8ffe27`);
4. inventory checkout isolation policies (`6d34c54`).

No branch has been pushed; `dev` is the authoritative local integration state.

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

## Storefront UI delivery (`feat/phase-12-storefront-rebuild`)

Delivered on top of the integrated purchase journey and merged into `dev`:

- Feature routes for home, search, category, product detail, merchant profile, cart, checkout, checkout success and failure, help, policies, and the account area (orders, order detail, notifications, profile, addresses).
- Customer authentication: sign-up, sign-in, password recovery, email verification, HttpOnly cookie sessions with CSRF protection, and a focused auth shell.
- Customer profile and saved addresses with checkout prefill; guest conversion and guest order claiming.
- Customer and guest order tracking with fulfillment milestones, payment coverage, and two-step buyer receipt confirmation.
- Elasticsearch-backed discovery with a category fallback when search is degraded, taxonomy-sibling related items, and vehicle selection with three-state fitment display.
- Trust and support content, automated accessibility (axe) coverage, and bundle size budgets in quality gates.
- Demo marketplace seed with governed product media.
- Cross-app UI consistency pass (layout, type scale, control sizing, semantic badge colors) across the storefront, merchant dashboard, and platform admin.

## Integration smoke evidence

| Task                             | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STOREUI12-200 SSR + SEO          | `app/routes/ssr-seo.smoke.spec.ts` covers metadata for home, search, category, product, help, policies, and all private routes. Live SSR check against the dev server: every route returns server-rendered HTML with its title; public routes carry a description and canonical URL; search is `noindex,follow`; cart, checkout, account, and order routes are `noindex,nofollow` without canonicals; unknown routes now return HTTP 404 instead of a soft 404. |
| STOREUI12-201 Guest checkout     | `features/checkout/guest-checkout.smoke.spec.tsx`: checkout completes through payment initiation without account creation.                                                                                                                                                                                                                                                                                                                                      |
| STOREUI12-202 Cart staleness     | `features/cart/cart-staleness.smoke.spec.tsx`: drift is shown explicitly and requires customer confirmation.                                                                                                                                                                                                                                                                                                                                                    |
| STOREUI12-203 Payment failure    | `features/checkout/checkout-failure.smoke.spec.tsx`: explicit failure recovery without implying order cancellation.                                                                                                                                                                                                                                                                                                                                             |
| STOREUI12-204 Search degradation | `features/catalog/search-degradation.smoke.spec.tsx`: category fallback stays visible when discovery fails.                                                                                                                                                                                                                                                                                                                                                     |
| Optional account surfaces        | `features/account/customer-auth-forms.spec.tsx`, `order-tracking.spec.tsx`, `customer-profile-addresses.spec.tsx`, and `guest-order-claim-panel.spec.tsx`. Signed-in pass with a locally registered customer at 1280px and 390px covered account, orders, profile, addresses, notifications, cart, and checkout.                                                                                                                                                |

Latest recorded result: `npx nx run-many -t typecheck,test -p @spareparts/storefront` passed (44 storefront test files, 250 tests).

## Known follow-ups

- A signed-in customer's email is held in memory only, so checkout does not prefill the email after a page reload. The session validation response does not return the email; fixing this needs an API field or an explicit decision to persist the label.
- Live Chapa and Telebirr hosted checkout still require a public HTTPS API host (see `payment-public-url-and-reconciliation-todo.md`).
- Unknown merchant profile ids render a soft not-found state with HTTP 200.

## Repository-state reconciliation

The original seven-file storefront WIP was reviewed against the delivered implementation and removed from the primary checkout because it was an incomplete intermediate implementation. In particular, its checkout client used sentinel order identity values, while the committed implementation derives customer, tenant, and cart identity server-side. Exact recovery copies are archived outside the repository at `/tmp/spareparts-stale-archive-20261126`.

All remaining auxiliary worktrees are intentionally preserved as clean historical references; none contains uncommitted implementation state. The lockfile stash is also intentionally retained as a historical backup even though it is superseded by the committed dependency resolution.

The old `feat/phase-6-payments` scaffold was reviewed as reference material only. It is not merge-ready under the payment contract tasks because it predates the current contracts layout, lacks coverage and exports, uses a wire-unsafe bigint money representation, and does not model the required tenant-obligation/payment session boundaries. Payment work should reimplement those concepts according to CONTRACTS-60 onward rather than merging the scaffold unchanged.
