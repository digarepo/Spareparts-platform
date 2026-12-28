# Iteration 05 finding-to-implementation matrix

Baseline `f2ba3da`, reviewed at 414x896 and 1337x867 on the authenticated
preview. Evidence lives in `tmp-probes/evidence-it05/` (untracked working
evidence) captured against the live dev server at `localhost:3411` with the
restarted API at `localhost:3400`.

| Route | Specific issue | Shared root cause | Proposed pattern | Implementation status | Browser evidence | Remaining limitation |
|---|---|---|---|---|---|---|
| `/dashboard` mobile | ~380px compliance block above sales | Checklist rendered before operational content | Sales first, compliance compact after content | Done: `ActivationChecklist` moved below `DashboardContent`; compact notice retained, critical locks still lead | `m-dashboard.png`, `320-dashboard.png` | Full checklist still shows pre-activation, by design |
| `/dashboard` | "2 outstanding" vs Verified settings | Two domain concepts: verification status vs compliance profile completeness | Clarify distinction in copy | Done: notice now states verification is complete and items are separate obligations | same | Needs server-side copy review later |
| `/dashboard` hero | No performance visualization | Hero had totals only | Restrained real-data sparkline, intentional zero state | Done: `SalesHeroSparkline` on the shared 7d trends query; "No completed sales in the last 7 days." | `m-dashboard.png` | Single-currency series pick when multiple exist |
| `/dashboard` hero | "0 low, 4 out of stock" | Naive count join | Omit zero segments | Done | `m-dashboard-2.png` | None |
| Shell mobile | Floating bell overlapped scrolled content | Overlay position | Reserved slim top row with bell slot on every screen | Done: header row always reserves the bell | `m-orders.png` | Costs ~48px vertical on roots |
| Mobile nav | Solid navy/amber active capsule | Badge-like active style | Subtle active surface + stronger icon/label; Sell keeps gold icon well | Done in `@spareparts/ui` bottom-navigation | `m-inventory.png` | None |
| `/inventory` | Untracked buried under tracked pages | Vertical stacking | Segmented Tracked (n) / Untracked (n) tabs, independent state | Done: shared `SegmentedControl` | `d-inventory.png`, `m-inventory.png` | Counts reflect loaded pages only |
| `/inventory` desktop | On hand/Reserved/Available without Allocated looked inconsistent | Missing column | Full stock breakdown | Done: Allocated column, budget reclaimed from Product/Physical count caps | `1920-inventory.png`, `d-inventory.png` | Watch widths at 1280 |
| All paged lists | Page 2 left viewport at bottom | No focus/scroll contract | Shared `usePagedResultsFocus` + `formatResultRange` (`1-20 of 81`, `81 of 81`) | Done: `MerchantDataTable`, `MobilePagination` and mobile lists on inventory, products, orders, fulfillment, payments, staff, sell | code + spot checks | Keyboard-path focus verified by code review; physical keyboard pending |
| `/sell` | Zero-stock items selectable (C26D185) | `sellable` did not require positive availability | Default `in_stock=true`; search widens with disabled explainers | Done: repository `inStockOnly`, controller `in_stock`, client default vs search, disabled row + aria-label | `m-sell-fixed.png`, `m-sell-search-zerostock.png` | Restock shortcut not added (kept read-only) |
| `/orders` | New badge same weight as status badges | Unread rendered as a domain badge | Dot + text label, subtle info row tint, status stays a badge | Done: list table + mobile card; `rowClassName` hook in shared table | `d-orders.png` | Tint subtlety to be reviewed on OLED |
| `/orders` a11y | Row action exposed raw ULID | Label used `order.id` | Human reference + product name + `, new` | Done | code | None |
| `/orders` | Cancelled next to Not Started looked contradictory | Rollup labelled pending work | `No fulfillment` neutral for cancelled-with-no-live-records; `No delivery record` kept for terminal evidence gaps | Done | `d-orders.png`, `m-orders.png` | None |
| `/notifications` | Instructions/buttons consumed first viewport | Intro-heavy layout | Compact prefs link + contextual Mark all read row, alerts first | Done | `m-notifications-fixed.png` | None |
| `/products` | Store catalog/Products/Products directory duplicated | Repeated headings | One title, one primary action, no section heading duplication | Done | `d-products.png` | None |
| `/staff` | Eyebrow "Store management" redundant | Eyebrow duplication | Removed | Done | sweep | None |
| `/settings/*` | No back context; logo treatment drifted | Missing parent link | `Settings` eyebrow link on all four children; circular logo fallback shared with sidebar | Done | `d-settings-store.png` | Breadcrumbs still absent elsewhere |
| Sell/Receive/Count | Forms stretched full desktop width | No workspace width contract | `max-w-lg` centered workspace, mobile action bar untouched | Done | `d-sell.png` | Wider review layout still desktop-appropriate |
| Price entry | Includes/Before VAT and Customer price labels | Ambiguous terminology | VAT inclusive / VAT exclusive; Subtotal, VAT (configured %), Total | Done | spec + code | Receipt already compliant |
| API | `in_stock`/`sellable` params | New query contract | `GET /inventory` filters, raw in-stock path preserves RLS snapshot | Done; running API restarted to pick it up | `m-sell-fixed.png` | Dev API is ts-node, not watch; restarts needed after API edits |

## Deferred / outstanding

- Nested sidebar disclosure for settings children (flat groups today).
- Product imagery in inventory cards (generic icon fallback remains; no asset
  pipeline wired).
- Rotating 2-of-1109 api fan-out failures: contention hypothesis documented in
  iteration-04 evidence; requires isolated-schema test infrastructure decision.
- WebKit and real-iOS keyboard evidence still required before completion;
  Chromium verified so far.
- Remaining widths 375/390/430 and dark desktop sweep for the preview pass.
