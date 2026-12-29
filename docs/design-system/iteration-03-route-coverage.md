# Iteration 03 merchant route coverage

Mobile coverage state of every merchant-dashboard route at the end of
Iteration 03. "Compact template" means the shared card-list + mobile
pagination pattern; "verified" means probed live at 390px with no
horizontal overflow. All routes render inside the headerless shell with
the floating notification bell.

| Route | Mobile state | Evidence |
|---|---|---|
| `/` (home) | Redesigned: navy hero, inline refresh, honest queues, product-first recents | verified, dashboard-after.png |
| `/dashboard` | Charts clipping-free, tooltips formatted, overview compacted | verified |
| `/orders` | Compact template, product-first cards, reconciled fulfillment badges | verified, list-orders-after.png |
| `/orders/:id` | Terminal honesty, shared presentation helper, bottom action | verified |
| `/sell` | Server search + Load more, keyboard-aware projection in action bar | verified |
| `/inventory` | Tracked pagination independent of untracked; both server-driven | verified, 8/8 e2e |
| `/inventory/receive` | Guided flow, mobile-capable | carried from iteration 02 |
| `/inventory/count` | Guided flow, mobile-capable | carried from iteration 02 |
| `/products` | Compact template product cards | verified, list-products-after.png |
| `/products/:id` | Publishing readiness, unsaved-work protection, VAT entry, media upload verified end-to-end | verified, product-readiness-after.png, unsaved-guard.png, upload-success.png |
| `/fulfillment` | Compact template, product-first cards, split distinction | verified, fulfillment-after.png |
| `/fulfillment/:id` | Action verbs, shared shipment cards, completed-job timeline | verified |
| `/payments` | Amount-first cards, per-order summary, verified bucket meanings | verified, payments-list-after.png |
| `/payments/:id` | Amount-first detail, attempt semantics, honest empty states | verified, payment-detail-after.png |
| `/notifications` | Single client-owned action, persistent urgency, hidden dead controls | verified, notifications-after.png |
| `/notifications/preferences` | Preference matrix, mobile-capable | carried, unchanged this iteration |
| `/staff` | Compact template, email fallback, role labels | verified, list-staff-after.png |
| `/staff/:id` | Human-first detail, single back path | verified, staff-detail-after.png |
| `/audit` | Human-language actions, compact cards | verified, audit-list-after.png |
| `/audit/:ref` | Readable field changes, actor resolution | verified, audit-detail-after.png |
| `/settings` | Directory | verified, settings-after.png |
| `/settings/store-profile` | Store identity editing, circular logo | verified |
| `/settings/legal-identity` | Legal identity editing | verified |
| `/settings/license-documents` | Type-grouped documents, collapsed history, multi-upload queue | verified |
| `/settings/contact` | Contact and location editing | verified |
| `/settings/operating-hours` | Operating hours editing | carried, unchanged this iteration |
| `/profile` | Personal-only, access evidence | verified, profile-after.png |
| `/more` | Deduped menu, brand footer | verified, more-after.png |
| `/dev/components` | Interactive catalogue, development builds only | verified, catalogue-light/dark.png |
| `/sign-in`, `/register`, `/invite/accept` | Public auth, brand-verified | carried |

Non-merchant surfaces:

| Surface | State |
|---|---|
| Storefront | Search fixed (proxy topology), image fallbacks graceful, real upload pipeline verified; cart/checkout composition not re-reviewed this iteration |
| Platform admin | Authenticated shell verified through real MFA; deep redesign deferred as the largest remaining surface |
