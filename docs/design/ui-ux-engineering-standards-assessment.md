# LeMekina UI/UX Engineering Standards — Assessment

**Status:** assessment for review — investigation, architecture and documentation only.
**Scope:** storefront (customer), merchant-dashboard (tenant operations), platform-admin (platform staff).
**Method:** route and component source audit, shared-infrastructure review, blueprint and reference analysis.

## 0. References and evidence basis

- `iamsajid.com/ui-cards` — accessible in full; the 7 card rules, radius/padding
  relationships, sticky primary surface, cut-fields test, cards-vs-rows rule and
  real-content robustness guidance in this document derive from it.
- The two YouTube references were not retrievable through available tooling
  (no transcript access). This assessment relies on the principles documented in
  the request and the iamsajid companion material; no claims are made about
  video-specific content.
- Functional evidence: 74 routes inventoried (22 storefront, 22 merchant, 30 admin
  including specs), 28 shared primitives in `@spareparts/ui`, three parallel
  app-level component layers.

## 1. Route-by-route screen state coverage matrix

Legend: **S** standard/shared component, **L** local ad-hoc, **—** absent, **n/a** not applicable
(read-only or public surface where the state cannot occur). "Empty" means a designed
zero-data state; "Search-empty" means a distinct no-results-for-filters state;
"Degraded" means partial-failure banner; "Refresh" means visible background-refresh
indication (LastRefreshed); "Perm" means a designed permission-denied state.

### 1.1 Storefront (SSR prefetch + hydrated react-query)

| Route                          | Load                | Refresh | Empty                    | Search-empty      | Error                | Degraded               | Perm             | Offline | Processing       | Success+next                       |
| ------------------------------ | ------------------- | ------- | ------------------------ | ----------------- | -------------------- | ---------------------- | ---------------- | ------- | ---------------- | ---------------------------------- |
| home                           | S (grid skeleton)   | n/a     | L                        | n/a               | S (page error state) | S (degraded banner)    | n/a              | —       | n/a              | n/a                                |
| search                         | S                   | n/a     | S                        | S (distinct copy) | S                    | S                      | n/a              | —       | n/a              | n/a                                |
| category                       | S                   | n/a     | S                        | S                 | S                    | S                      | n/a              | —       | n/a              | n/a                                |
| product                        | S                   | n/a     | S (not-found state)      | n/a               | S                    | —                      | n/a              | —       | n/a              | n/a                                |
| merchant (storefront view)     | S                   | n/a     | S                        | n/a               | S                    | —                      | n/a              | —       | n/a              | n/a                                |
| cart                           | L (instant, client) | n/a     | L ("Your cart is empty") | n/a               | S (AppErrorState)    | S (sync error surface) | n/a              | —       | L (line ops)     | n/a                                |
| checkout                       | L                   | n/a     | L                        | n/a               | L                    | —                      | n/a              | —       | L (step pending) | S (success route)                  |
| checkout-success               | n/a                 | n/a     | n/a                      | n/a               | S                    | n/a                    | n/a              | —       | n/a              | S ("Keep shopping", "View orders") |
| checkout-failure               | n/a                 | n/a     | n/a                      | n/a               | S                    | n/a                    | n/a              | —       | n/a              | L (recovery panel)                 |
| orders (account)               | L                   | n/a     | L                        | n/a               | L                    | —                      | S (sign-in gate) | —       | n/a              | n/a                                |
| order-detail                   | L                   | n/a     | n/a                      | n/a               | L                    | —                      | S                | —       | n/a              | n/a                                |
| account\* (5 routes)           | L                   | n/a     | n/a                      | n/a               | L                    | —                      | S                | —       | L (form pending) | L (inline success)                 |
| notifications                  | L                   | n/a     | L                        | n/a               | L                    | —                      | S                | —       | n/a              | n/a                                |
| policies                       | S (static)          | n/a     | n/a                      | n/a               | n/a                  | n/a                    | n/a              | —       | n/a              | n/a                                |
| help                           | S (static)          | n/a     | n/a                      | n/a               | n/a                  | n/a                    | n/a              | —       | n/a              | n/a                                |
| sign-in/up/forgot/reset/verify | L                   | n/a     | n/a                      | n/a               | L                    | n/a                    | n/a              | —       | L                | L                                  |
| not-found                      | n/a                 | n/a     | S                        | n/a               | n/a                  | n/a                    | n/a              | —       | n/a              | n/a                                |

### 1.2 Merchant dashboard (react-query)

| Route                          | Load | Refresh | Empty                    | Search-empty | Error | Degraded | Perm | Processing         | Success+next                                              |
| ------------------------------ | ---- | ------- | ------------------------ | ------------ | ----- | -------- | ---- | ------------------ | --------------------------------------------------------- |
| dashboard                      | S    | S       | L (activation checklist) | n/a          | S     | S        | S    | n/a                | S (checklist journey)                                     |
| products                       | S    | S       | S (table emptyState)     | S            | S     | S        | S    | L (dialog pending) | S (open product detail)                                   |
| product-detail                 | S    | S       | S                        | n/a          | S     | S        | S    | L                  | L (publish → stays)                                       |
| orders                         | S    | S       | S (filter-aware)         | S            | S     | S        | S    | n/a                | n/a                                                       |
| order-detail                   | S    | S       | L                        | n/a          | S     | —        | S    | L                  | S (fulfillment link) — **gap: after completion, nothing** |
| fulfillment                    | S    | S       | S                        | S            | S     | S        | S    | n/a                | n/a                                                       |
| fulfillment-detail             | S    | S       | —                        | n/a          | S     | —        | S    | L                  | L (completion → stays, **no next link to order**)         |
| inventory                      | S    | S       | S                        | S            | S     | S        | S    | L                  | L                                                         |
| payments/payment-detail        | S    | S       | S                        | n/a          | S     | S        | S    | n/a                | n/a                                                       |
| staff/staff-detail             | S    | S       | S                        | n/a          | S     | S        | S    | L                  | L                                                         |
| audit/audit-detail             | S    | S       | S (filter-aware)         | S            | S     | —        | S    | n/a                | n/a                                                       |
| settings                       | S    | S       | n/a                      | n/a          | S     | —        | S    | L                  | L                                                         |
| profile                        | S    | S       | n/a                      | n/a          | S     | —        | S    | L                  | L                                                         |
| register/invite-accept/sign-in | L    | n/a     | n/a                      | n/a          | L     | n/a      | n/a  | L                  | L                                                         |
| not-found                      | n/a  | n/a     | S                        | n/a          | n/a   | n/a      | n/a  | n/a                | n/a                                                       |

### 1.3 Platform admin (react-query)

| Route                           | Load | Refresh | Empty | Search-empty | Error | Degraded | Perm | Processing | Success+next |
| ------------------------------- | ---- | ------- | ----- | ------------ | ----- | -------- | ---- | ---------- | ------------ |
| dashboard                       | S    | S       | L     | n/a          | S     | S        | S    | n/a        | n/a          |
| tenants                         | S    | S       | S     | S            | S     | S        | S    | n/a        | n/a          |
| tenant-detail                   | S    | S       | S     | n/a          | S     | S        | S    | L          | L            |
| staff/staff-detail              | S    | S       | S     | S            | S     | S        | S    | L          | L            |
| audit/audit-detail              | S    | S       | S     | S            | S     | —        | S    | n/a        | n/a          |
| policies (+diff)                | S    | S       | S     | n/a          | S     | —        | S    | n/a        | n/a          |
| payments                        | S    | S       | S     | n/a          | S     | S        | S    | n/a        | n/a          |
| categories                      | S    | S       | S     | S            | S     | S        | S    | L          | L            |
| fitment                         | S    | S       | S     | S            | S     | S        | S    | L          | L            |
| search-governance               | S    | S       | —     | n/a          | S     | S        | S    | L          | L            |
| system-health                   | S    | S       | n/a   | n/a          | S     | —        | S    | n/a        | n/a          |
| roles                           | S    | S       | —     | n/a          | S     | —        | S    | L          | L            |
| settings/profile                | S    | S       | n/a   | n/a          | S     | —        | S    | L          | L            |
| sign-in/invite-accept/not-found | L    | n/a     | S     | n/a          | L     | n/a      | n/a  | L          | L            |

### 1.4 Cross-cutting state findings

| State                | Assessment                                                                                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial loading      | Strong: shared skeleton tables/grids everywhere data-driven.                                                                                                                                                                                                              |
| Background refresh   | Admin/merchant show `LastRefreshed` consistently; storefront n/a by design (SSR). No visible "refreshing now" indicator anywhere — `isRefetching` is never surfaced.                                                                                                      |
| Empty                | Strong coverage: shared `emptyState` slots on all data tables plus filter-aware copy (verified on merchant audit, admin audit, roles, search-governance).                                                                                                                 |
| Search-empty         | Present on filterable lists in all three apps (filter-aware copy verified).                                                                                                                                                                                               |
| Error                | Consistent boundary + inline states; several storefront flows use generic "unavailable, unverified information is not shown" which hides recoverability.                                                                                                                  |
| Partial failure      | `evaluateAdminDataDegradation` + `DegradedDataBanner` — mature on multi-query surfaces (dashboards, product-detail, tenant-detail). Single-query detail routes are all-or-nothing by data shape, which is correct; residual risk is multi-source widgets on detail pages. |
| Permission denied    | Auth gates redirect rather than explain; no inline "your role cannot perform this" state — a merchant viewer sees disabled buttons with no reason.                                                                                                                        |
| Offline              | **Absent platform-wide.** No connectivity detection, no offline banner, no retry-on-reconnect in any app.                                                                                                                                                                 |
| Processing           | Governed dialogs show pending spinners consistently (strong).                                                                                                                                                                                                             |
| Success + next       | Inconsistent: good on products (open detail), fulfillment creation (open fulfillment), checkout success; absent on order completion, fulfillment completion, inventory adjustments, staff invites (silent close + toast).                                                 |
| Unreachable recovery | Mostly covered (`onRetry` wired on error states and cart sync). Verified gap: merchant order-detail fetch failure renders text only with no retry affordance.                                                                                                             |

## 2. Cross-application UX defect register

**F = functional defect, C = cosmetic/consistency, P = product enhancement.**

| ID     | Sev  | App            | Defect                                                                                                                                                                                                           | Class |
| ------ | ---- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| UX-001 | high | all            | No offline/connectivity state anywhere; mutations fail with generic errors on network loss                                                                                                                       | F     |
| UX-002 | high | merchant+admin | Detail pages are all-or-nothing: no degraded banner when secondary sections fail                                                                                                                                 | F     |
| UX-003 | high | merchant       | No visible path after order `completed` or fulfillment `completed` — lifecycle dead-ends (see continuity map)                                                                                                    | F     |
| UX-004 | med  | all            | Permission-denied is invisible: disabled buttons carry no reason; no "contact your admin" state                                                                                                                  | F     |
| UX-005 | med  | merchant+admin | Background refetch is silent; stale data indistinguishable from fresh                                                                                                                                            | F     |
| UX-006 | med  | merchant       | order-detail fetch failure has no retry affordance (text only)                                                                                                                                                   | F     |
| UX-007 | med  | merchant       | Jargon in primary copy: "Tenant-scoped order lines…", "stock backing … reserved to allocated", "validated again server-side", "correlation ID", "governance reason"                                              | C     |
| UX-008 | med  | all            | `CopyableId`/ULIDs prominent on detail summaries; fine as secondary, noisy as primary                                                                                                                            | C     |
| UX-009 | low  | storefront     | guest cart sync failure copy does not say whether items are preserved locally                                                                                                                                    | C     |
| UX-010 | low  | merchant       | fulfillment detail links back to its order (verified); residual gap folded into UX-003                                                                                                                           | C     |
| UX-011 | low  | all            | Three parallel implementations of the same concepts: OperationalState (merchant) vs operational-state (admin copy) vs AppErrorState/NotFoundState/StatusPill (storefront); DegradedDataBanner duplicated per app | C     |
| UX-012 | low  | merchant+admin | Descriptions repeat engineering scope ("tenant-scoped", "privacy-safe") in page headers merchants read                                                                                                           | C     |
| UX-013 | low  | storefront     | checkout-success order IDs render raw ULIDs to customers                                                                                                                                                         | C     |
| UX-014 | info | all            | Radius token consistent (0.625rem); but three separate app.css token files duplicate and drift (storefront hue 252, merchant 185, admin 242; storefront uses surface layering the others lack)                   | C     |

## 3. Existing component inventory

**Shared (`@spareparts/ui`):** 28 shadcn primitives (button variants, card, table,
badge, field, skeleton, sonner toast, dialog family, selects, pickers, sidebar,
tooltip, breadcrumb…), `ThemeProvider` (light/dark/system), `format.ts`
(money/date/timezone), `form-styles.ts`, `utils.cn`.

**Per-app page layers (parallel, near-identical):**

- `AdminPage`/`MerchantPage`, `AdminPageHeader`/`MerchantPageHeader`,
  `AdminSection`/`MerchantSection`, `AdminCard`/`MerchantCard`,
  `AdminButton`/`MerchantButton` (sizing contract over shared Button),
  `AdminBreadcrumbs`/`MerchantBreadcrumbs`, `AdminLastRefreshed`/`MerchantLastRefreshed`,
  `CopyableId`, `DetailItem`, route-placeholder pages.
- State kits: `OperationalState` (exists in **both** merchant and admin as separate
  files), `DegradedDataBanner` + `evaluateAdminDataDegradation` (duplicated),
  `AppErrorState`, `AuthAccessState`, route error boundaries, sign-in forms,
  password forms.
- `MerchantDataTable`/`AdminDataTable` (mature: skeleton rows, emptyState slot,
  error surface, `mobileLayout='cards'`, server pagination) — the strongest
  shared-pattern candidate.
- `GovernanceActionDialog` — the governed-mutation pattern (scope items, typed
  confirmation, reason field, outcome panel) used consistently in both internal apps.
- Storefront: `AppErrorState`, `NotFoundState`, `DegradedBanner`, `RouteErrorBoundary`,
  `StatusPill`, `PriceDisplay`, skeleton grids — same concepts, separate implementations.

## 4. Proposed design principles (permanent standards)

1. **Layout first, box second.** If a region only holds together because of its
   card border, the layout is wrong. Fix spacing and hierarchy before adding chrome.
2. **Strongest card = the interactive thing.** Reserve the emphasized surface
   (shade + shadow) for the primary action region; supporting context gets a thin
   border or none. One emphasized card per view.
3. **Cards for browsing, rows for comparing.** Product/media grids are cards;
   orders, inventory, staff, audit remain rows. Never render comparison data as cards.
4. **Radius is a brand constant; inner radius = outer − padding (min 8–12px).**
   Keep `--radius` single-sourced; nested surfaces use `max(8px, outer − padding)`.
5. **Answer the worry beside the button.** Every consequential action states its
   immediate consequence in one line under/near the trigger ("You will not be
   charged yet", "This releases the reserved stock").
6. **Cut what a user would click without.** Every field on a card/row must pass
   the would-they-still-click test; hide the rest behind detail views.
7. **Real content breaks layouts.** Every list/detail must tolerate missing
   images, zero reviews, 40-char names, 6-digit amounts, empty collections —
   designed, not truncated-by-accident.
8. **Every state is designed.** The 12-state checklist (section 1.4) is a
   definition-of-done item, not a nice-to-have. Distinguish applicable from n/a.
9. **Success includes the next step.** A completed mutation always offers the
   most likely next eligible action or an explicit "you are done" statement.
10. **Accessible by default.** 1px-max focus rings with visible contrast, labeled
    badges (never color-only), keyboard-complete dialogs — existing conventions
    already enforce this; keep it.

## 5. Design token recommendations

- **Single-source the core ramp:** extract the shared scales (radius 0.625rem
  system, spacing, semantic foregrounds) into `packages/ui` tokens consumed by
  all three app.css files. App files keep only their brand hue + surface deltas.
- **Storefront surface layering** (`--surface-page`/`--surface-standard`) is the
  most evolved model — promote it as the shared pattern rather than flattening it.
- **Keep per-app brand hues distinct** (storefront customer-facing vs internal
  tools) but derive semantic tokens (warning/success/destructive) from one ramp —
  today each app redefines them independently and they are drifting.
- Dark mode is token-driven everywhere already; verify dark-mode contrast per
  app in visual tests rather than re-architecting.
- Adopt the documented radius/padding rule in card variants: card padding never
  smaller than effective radius; nested interactive surfaces compute inner radius
  from outer minus padding.

## 6. Proposed shared component architecture

Promote to `@spareparts/ui` (or a thin shared `components/` layer on it), keeping
app wrappers as sizing/branding adapters only:

| Proposed shared component                    | Consolidates                                                   | Notes                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `OperationalState` (single)                  | merchant+admin copies + storefront AppErrorState/NotFoundState | tone + icon + action slots; the canonical full/partial-state surface                   |
| `DegradedDataBanner` + degradation evaluator | 2–3 copies                                                     | partial failure is a first-class state                                                 |
| `PageHeader`                                 | Admin/Merchant headers                                         | already parallel-shaped; storefront has none (by design)                               |
| `DataTable` core                             | Merchant/AdminDataTable                                        | shared skeleton/empty/error/mobile-cards internals; app wrappers keep column contracts |
| `GovernanceActionDialog`                     | merchant+admin copies exist as near-identical                  | the governed-mutation pattern is a platform strength — single-source it                |
| `EmptyState` slot variants                   | per-table inline JSX                                           | standard empty vs search-empty vs permission-empty                                     |
| `OfflineBanner` (new)                        | —                                                              | connectivity listener + queued-mutation note; small, no new deps                       |
| `MediaFallback` (new)                        | product image error paths                                      | aspect-ratio placeholder + broken-image state per card rules                           |
| `FinancialBreakdown` (new)                   | order/cart totals dl blocks                                    | shared money-line layout used on 3 surfaces already                                    |

Do **not** add Storybook/dependency — see §7. No new runtime libraries anywhere.

## 7. Visual development and deterministic testing

**Component gallery:** a hidden dev-only route per app (`/__ui`) rendering the
shared component catalog in all states is cheaper than Storybook, needs zero new
dependencies, and reuses the real app shell — recommended over adopting Storybook.
Optional later; the testing layer below is the durable value.

**Playwright coverage matrix (deterministic, no new runtime deps):**

| Scenario              | Mechanism                                     |
| --------------------- | --------------------------------------------- |
| Slow network          | `page.route` latency injection on API calls   |
| Empty data            | route intercept → `[]` fixtures               |
| API failure           | route intercept → 500/503                     |
| Partial failure       | mixed intercepts (section endpoints only)     |
| Overflow              | long strings/large amounts fixture data       |
| Broken images         | route intercept → 404/aborted media           |
| Long names/amounts    | seeded fixtures (40+ char names, 7-digit ETB) |
| Permission restricted | fixture user with viewer role                 |
| Viewports             | existing projects + mobile viewport project   |
| Keyboard nav          | focus assertions through dialogs/tables       |
| Light/dark            | `page.emulateMedia({colorScheme})`            |

Skeleton-targeted assertions: assert `naturalWidth>0` on product images (pattern
already proven in `e2e/production/product-media.spec.ts`), table→empty-state
transitions, degraded banner visibility, focus trapping in governed dialogs.

## 8. Language simplification table

| Current (engineering)                                                         | Proposed (business)                                          | Where                                  |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------- |
| "Tenant-scoped order lines, operational state, payment outcome, and timeline" | "Order lines, progress, payment, and history for your store" | order-detail header                    |
| "stock backing … reserved to allocated"                                       | "sets aside the stock for this order"                        | fulfillment dialog                     |
| "validated again server-side"                                                 | "checked again before it is saved"                           | same                                   |
| "correlation ID"                                                              | "reference"                                                  | error outcomes                         |
| "governance reason"                                                           | "reason (shown in the order history)"                        | action dialogs                         |
| "Composition cannot exceed ordered quantities"                                | "You cannot prepare more than was ordered"                   | fulfillment dialog                     |
| "auditReference" label                                                        | "record reference"                                           | outcome panels                         |
| ULID as primary detail value                                                  | keep, but in `CopyableId` secondary row (already)            | detail pages                           |
| "degraded data" (internal)                                                    | "some information could not be loaded"                       | banners (internal only today — verify) |
| "permission" toggles                                                          | role names in business terms where shown                     | staff surfaces                         |

Authorization/audit strength is preserved: the _label_ softens, the underlying
reference remains copyable and the reason is still mandatory and recorded.

## 9. Workflow continuity assessment

| Journey                                       | Continuity verdict                                                                                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merchant onboarding → first product           | **Good**: activation checklist drives next steps; registration rejection gives guidance.                                                                                            |
| Product create → publish → sellable           | **Good**: create dialog links to detail; publish path exists on detail. Gap: no bulk creation (recorded as later productivity feature per instruction).                             |
| Inventory init → stock accuracy               | **Partial**: adjustment succeeds silently; no "create another" or variance-review next action.                                                                                      |
| Guest checkout → order placed                 | **Good**: success page offers keep-shopping + view-orders; guest-to-account panel exists.                                                                                           |
| Order confirm → fulfillment → ship → complete | **Fixed this release** for creation+completion; remaining gaps: fulfillment-detail completion doesn't link back to order; order completion shows no "next order" or summary action. |
| COD collection                                | **Dead end (ACC-013)**: no surface to record cash collection; payment stays "not recorded" forever — product-design decision pending.                                               |
| Returns                                       | **Absent**: no returns surface exists in any app (recorded gap, out of scope of this release).                                                                                      |
| Platform: approve merchant → tenant healthy   | **Partial**: approval completes; no "configure next step" guidance on tenant-detail.                                                                                                |
| Staff invite → accepted                       | **Partial**: invite sends silently; no pending-invitation status surface.                                                                                                           |

## 10. Prioritized implementation roadmap

**Phase A — foundations (shared, low risk):**

1. Single-source `OperationalState`, `DegradedDataBanner`, page headers into
   `@spareparts/ui`; app wrappers become thin aliases. (Unblocks everything else.)
2. `OfflineBanner` + connectivity-aware mutation retry copy.
3. Language pass per §8 (pure copy edits, high merchant-facing value).

**Phase B — state coverage (functional):** 4. Degraded/partial-failure banners on detail routes (order, fulfillment, staff, tenant). 5. Permission-denied inline states with "who can grant this" guidance. 6. Retry affordance on merchant order-detail fetch failure; audit-detail already covered. 7. Success+next actions: order completion, fulfillment completion, inventory
adjustments, staff invites. 8. `isRefetching` visible indication on list surfaces.

**Phase C — visual quality (cosmetic):** 9. Token consolidation per §5 (radius/padding rule in card variants). 10. `MediaFallback` for product images; broken-image + missing-image states. 11. `FinancialBreakdown` shared component (order detail ×2 apps + checkout). 12. Dev component gallery (`/__ui`) optional.

**Phase D — verification:** 13. Playwright deterministic state matrix per §7. 14. Definition-of-done adoption (§11) as review checklist.

**Dependencies:** A must precede B/C. Product-design dependency: ACC-013 (COD
collection), bulk product creation (deferred per instruction), returns (unscheduled).

## 11. Proposed UI/UX definition of done

A route or major data component is done when:

1. Every applicable state of the 12-state checklist is designed and evidenced
   (loading, refreshing, empty, search-empty, loaded, overflow, error, degraded,
   permission, offline, processing, success+next) — with n/a states justified.
2. Layout holds without its card chrome; emphasis is reserved for the primary
   interactive surface.
3. Copy passes the jargon test: no scope/actor/provisioning terminology on
   business surfaces; references exist but are secondary.
4. Success ends with a next action or explicit closure.
5. Real-content robustness: long names, missing images, zero/large values verified.
6. Mobile (responsive collapse or mobile cards layout) and keyboard paths verified.
7. Light and dark modes verified.
8. Deterministic Playwright coverage for new states where feasible.
9. Shared components used; no new app-local duplicate of an existing pattern.
10. Authorization, audit and governance requirements unweakened.

## 12. Effort estimate and dependencies

| Phase            | Effort             | Notes                                                 |
| ---------------- | ------------------ | ----------------------------------------------------- |
| A foundations    | ~1–2 days          | mechanical consolidation + offline banner + copy pass |
| B state coverage | ~3–5 days          | detail-route degradation is the largest piece         |
| C visual quality | ~2–3 days          | tokens, media fallback, financial breakdown           |
| D verification   | ~2–3 days          | Playwright matrix + dev gallery                       |
| **Total**        | **~1.5–2.5 weeks** | single engineer, sequential; parallelizable per app   |

Dependencies: none external. ACC-013 and returns are product decisions that
change workflow maps if approved; bulk product creation recorded as a later
merchant productivity feature, not designed here.

## 13. Explicit non-goals for this assessment

- No visual redesign initiated; LeMekina identity and brand direction preserved.
- No bulk product creation (recorded as later productivity feature).
- No component library or runtime dependency introduced.
- No changes to the consolidated functional release; this work is independent
  documentation on its own branch.
