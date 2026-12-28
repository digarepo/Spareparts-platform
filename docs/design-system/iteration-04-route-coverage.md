# Iteration 04 merchant route coverage

Mobile coverage state of every merchant-dashboard route at the end of
Iteration 04. "Verified" means probed live at mobile width against the
isolated `lemekina_merchant_dev` fixture database; baseline screenshots
live in `docs/design-system/evidence-it04/` (414x896 unless noted).

| Route | Iteration-04 state | Evidence |
|---|---|---|
| `/` (home) | Unchanged from iteration 03 redesign | baseline-home.png |
| `/dashboard` | Carried, unchanged | baseline-home.png |
| `/orders` | Compact cards with per-staff `New` cue from `MerchantOrderView` | orders-new-cue-390.png |
| `/orders/:id` | Shared order receipt (subtotal, VAT, total rule, delivery, grand total); authorized read records the viewer's view | order-receipt-390.png, baseline-order-detail.png |
| `/sell` | Carried, unchanged | baseline-sell.png |
| `/inventory` | Expanded card: on hand, available, reserved, allocated, reconciliation, last count, count history, recent movements, unit labels | inventory-expanded-390.png, baseline-inventory.png |
| `/inventory/receive` | Carried, unchanged | baseline-inventory-receive.png |
| `/inventory/count` | Carried, unchanged | baseline-inventory-count.png |
| `/products` | Add product navigates to addressable page (dialog removed) | baseline-products.png |
| `/products/new` | NEW route: addressable creation, contextual action bar (Cancel, Create), 16px mobile inputs, visual-viewport-aware, `useBeforeUnload` for reload/close plus two-step Cancel confirmation for dirty drafts | product-new-390.png, product-new-keyboard-390.png, product-new-unsaved.png, journey-product-created.png |
| `/products/:id` | Carried (readiness guide, unsaved-work dialogs from iteration 03) | baseline-product-detail.png |
| `/fulfillment` | Carried | baseline-fulfillment.png |
| `/fulfillment/:id` | Carried | baseline-fulfillment-detail.png |
| `/payments` | Carried | baseline-payments.png |
| `/payments/:id` | Carried | baseline-payment-detail.png |
| `/notifications` | Carried | baseline-notifications.png |
| `/notifications/preferences` | Carried; touch-scroll verified (real overflow route) | baseline-notif-prefs.png |
| `/staff` | Carried | baseline-staff.png |
| `/staff/:id` | Carried | baseline-staff-detail.png |
| `/audit` | Carried | baseline-audit.png |
| `/audit/:ref` | Carried | baseline-audit-detail.png |
| `/settings` | Shared `MobileShell` sized to the visual viewport; scroll direction and bounded overscroll verified with real touch input | baseline-settings.png |
| `/settings/store` | Carried | baseline-settings-store.png |
| `/settings/contact` | Carried | baseline-settings-contact.png |
| `/settings/verification` | Carried | baseline-settings-verification.png |
| `/settings/documents` | Carried | baseline-settings-documents.png |
| `/settings/operating-hours` | Carried; real overflow route, touch-scroll verified | baseline-settings-hours.png |
| `/profile` | Carried | baseline-profile.png |
| `/more` | Carried | baseline-more.png |
| `/dev/components` | Carried (development builds only) | iteration 03 evidence |
| `/sign-in`, `/register`, `/invite/accept` | Public auth, carried | iteration 03 evidence |

## Structural changes this iteration

- `MerchantOrderView` model (`packages/db/prisma/schema.prisma`),
  migration `20261227210000_merchant_order_views`, RLS
  `packages/db/rls/104-merchant-order-views.sql`. Views are keyed
  (tenant, order, account); recorded by the service only after the
  authorized detail read succeeds; list and detail projections join the
  current viewer's row. Cross-staff isolation verified through the real
  API (owner viewed 6 of 10, ops saw all 10 unviewed and recorded its
  own view independently) and pinned by
  `apps/api/e2e/tenant-orders.e2e.spec.ts`.
- `/products/new` registered in `apps/merchant-dashboard/app/routes.ts`
  and `app/lib/navigation/route-inventory.ts`; the products-list dialog
  flow was removed.
- `MobileShell` (`packages/ui/src/components/ui/mobile-shell.tsx`) now
  sizes itself to the visual viewport with an explicit fixed box and a
  single scrollable `<main>`; touch probes show scrollTop 0 -> 686 on
  upward swipe, 686 -> 0 on downward swipe, and no pull movement at top.
- Order detail totals moved to the shared `order-receipt` component on
  both mobile and desktop compositions.
- VAT price entry is literal: switching between VAT-inclusive and
  VAT-exclusive modes no longer converts the typed number; the label
  states the interpretation and the decomposition reads from the
  literal value (10 toggles probed live).
