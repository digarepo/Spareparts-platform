# Iteration 03 checkpoint evidence

Operator-facing evidence tables for the second physical iPhone acceptance
round. Screens are grouped by the 54-page evidence PDF
(`newshot2.pdf`, extracted `page-001` through `page-054`). Every commit is
on `lemekina/design-program`, pushed, nothing merged or deployed.

## Dev URLs and served commit

Services run in `/tmp/wt-design` on the branch `lemekina/design-program`.
The merchant dashboard proxy targets the API at `localhost:3400` started
with `PORT=3400` and `ORDER_EVENT_DELIVERY_WORKER_ENABLED=true`.

- Merchant dashboard: port 3401 (phone URL: the Mac's current interface
  address on port 3401, for example `http://172.20.10.6:3401/` on hotspot
  or the Tailscale address when available)
- Storefront: port 3402
- Platform admin: port 3403
- Interactive component catalogue: `/dev/components` on the merchant
  dashboard (development builds only)

Sign-in: `owner-1796129678@merchant-a.test` / `E2eDevPassword123!`
Platform admin fixture: `dev-admin@spareparts-platform.test` /
`E2eDevPassword123!` with authenticator secret `JBSWY3DPEHPK3PXP`
(documented in the operator review guide).

## Checkpoint table: directive workstreams

| Workstream | Old symptom | Exact visible change | Route | Commit | Evidence | Remaining gap |
|---|---|---|---|---|---|---|
| Mobile shell | Opaque header strip ate the top of every page; bell embedded in it; Orders badge mirrored notification count | Header removed on root pages; floating circular bell upper right; Orders badge independent | `/`, `/orders`, all root routes | `f24cb53` | dashboard-after screenshots | none known |
| Dashboard charts | Revenue amount clipped at card edge; tooltip jammed value and series together; plot reached card edge | Grid item `min-w-0` breaks the measurement feedback loop; tooltip formats label and value on separate lines | `/dashboard` | `f24cb53` | chart probes zero overflow | hero trend deliberately not synthesized; honest empty state when no sales |
| Dashboard metrics | "29 open" implied a sum of independent queues | Rows show each queue separately; no summed total anywhere | `/dashboard` | `f24cb53` | live copy inspection | none |
| Recent orders | Home led with order references while Orders led with products | Shared product-first row: first product name, quantity, extra line count, short reference, status, time, amount | `/`, `/orders` | `f24cb53` | both surfaces verified | search by reference preserved |
| Sell pagination | List ended with no continuation; unbounded fetch; client-side-only search | Server-side search and bounded pages with Load more and honest counts ("20 of 33"); deep SKUs findable from page one | `/sell` | `ffb51fb` | live traversal 20 then all 33 | cursor restoration after drill-in is scroll-position-only |
| Untracked pagination | Hardcoded 100-row cap; tracked pagination governed untracked | Own query key, search, count, pagination, retry; 61/61 fixture traversal 20/20/20/1 verified in e2e | `/inventory` | `ffb51fb` | 8/8 pagination e2e tests | none known |
| Keyboard sell feedback | Projected balance clipped beneath footer with keyboard open | Projection moved into always-visible action bar replacing redundant copy; quantity, projection and Review visible together at 400px height | `/sell` | `ffb51fb` | reduced-viewport probe | physical keyboard behavior is emulation-verified only |
| Profile | Mixed store and personal identity; role codes; no sign-in evidence | Personal-only profile: display name, email, phone, job title, role labels, last sign-in and profile-updated evidence | `/profile` | `ac244c8` | profile-after screenshot | none known |
| Settings | One monolithic page; license documents flat; no deep links | Directory with store profile, legal identity, license documents, contact sections; documents grouped by type with collapsed history; circular logo | `/settings/*` | `ac244c8` | directory + documents screenshots | none known |
| More page | Identity tile and "Your account" duplicated the same destination; no brand footer | Tile removed from menu list, brand footer added | `/more` | `ac244c8` | more-after screenshot | none |
| Terminal order contradiction | Detail asserted "Delivery and collection are finished" while admitting no fulfillment record; list showed "Completed" beside "Not Started" | Shared terminal presentation: "Order marked complete. Delivery record unavailable." everywhere; list badges reconcile count and status | `/orders/:id`, `/orders` | `cd5442d` | order M7E8BM verified live | enforcement proposal only (`987f350`), no behavior change without approval |
| Fulfillment lists | Every row titled "Carrier Delivery" with no product identity | Product-first cards: product anchor, method, status, split distinction ("one of N fulfillments") | `/fulfillment` | `d12df2e` | list-after screenshot | none known |
| Fulfillment detail | Generic transitions; shipments duplicated on mobile; completed jobs looked active | Action verbs per method, shared shipment cards with disclosure, completed-job timeline presentation | `/fulfillment/:id` | `d12df2e` | detail-after screenshots | none known |
| Payments | Raw ULIDs as titles; two failed rows for one order counted twice; failure reasons hidden | Amount-first cards, human order reference, repeated-episode disclosure, per-order outcome summary (failed 3 to 2 correction), verified bucket meanings | `/payments` | `e3b6de6` | summary probe + list screenshots | none known |
| Payment detail | ULID-centric; attempts indistinguishable; empty sections | Amount-first summary, attempt-versus-outcome explanation, honest zero-attempt empty state, no failure filler on success | `/payments/:id` | `e3b6de6` | three detail screenshots | none known |
| Notifications | Server copy embedded instructions duplicating client action; mixed verbs; urgency lost when read; dead Mark-all-read | Factual server bodies, single client-owned action line, consistent verbs, persistent urgency after read, control hidden at zero unread | `/notifications` | `497c775` | end-to-end escalation probe | legacy stored bodies filtered presentationally, never rewritten |
| Staff | Empty names where no display name; raw role codes; duplicate back navigation | Email fallback identity, readable role labels, single back path | `/staff`, `/staff/:id` | `90f72da` | detail screenshot | none known |
| Activity log | Raw event names and JSON diffs | Human-language actions, readable field changes, actor resolution including system rows | `/audit`, `/audit/:ref` | `b32a2bf` | audit-detail screenshot | none known |
| Compact list template | Products/staff desktop tables on mobile; duplicated headings; inline pagination forked | Shared `MobilePagination`, product and staff card lists, heading cleanup across five routes, refresh no longer full-width | `/products`, `/staff` | `31b588c` | three-route live probes | none known |
| Product workflows | Unguided creation; no readiness guidance; work lost on accidental close | Publishing readiness card with honest required/optional derivation; unsaved-work protection with explicit discard step; VAT entry in creation | `/products/:id` | `e67ee6a` | creation-to-readiness probe + guard screenshots | images/categories/part numbers remain post-creation editing steps by design |
| Storefront hydration | Console hydration warnings unroot-caused | Root cause: React Router 7.18.x dev-only critical-CSS nonce artifact (upstream, fixed only in v8.5.3); production build verified zero warnings; zero user impact | storefront | `ea00b0e` | production-build probe | resolution is the eventual v8 framework upgrade |
| Media uploads | Uploads hit dead localhost:3000, impossible on any device | Same-origin `/api` upload URLs through the proxy topology; real PNG verified end-to-end (bytes transferred, renders at natural size) | `/products/:id` media | `ea00b0e` | upload probe with naturalWidth evidence | legacy fixture images still 404 by data reality, placeholders correct |
| Admin verification | MFA-enrolled fixtures blocked all authenticated verification | Documented dev fixture with every gate satisfied; real TOTP path verified, never bypassed | admin `/dashboard` | `aba7e1b` | admin shell screenshot | deep admin redesign remains the largest open surface |
| Component catalogue | Markdown inventory only | Interactive live catalogue: specimens across transaction states, 320px width frames, both themes, forms, navigation, permissions, recovery; excluded from production | `/dev/components` | `5cd9152` | light/dark screenshots | none |
| Transition governance | Terminal orders without fulfillment evidence; contradictory dead matrix | Read-only proposal: matrix as-enforced, eligibility derivation design, test-first plan, operator decision points; nothing enforced | docs | `987f350` | proposal document | awaits operator decision |
| Inventory diagnostics | No visibility into what the fixed sweep would do | Read-only dry-run projection (22 pending would cancel, 31 units, 9 confirmed protected) and custody audit (5 drifted rows, negative-drift overselling risk, zero negative rows) | script | `9033e65` | diagnostic output | drifted rows remain as recorded; no repair without approval |

## 54-page disposition map

Grouped by capture series; page numbers refer to the extracted evidence PDF.

| Pages | Surface | Disposition |
|---|---|---|
| 1 | Sign-in | Brand mark verified authoritative; unchanged by design |
| 1-5 | Dashboard, shell, charts | Transformed: headerless shell, floating bell, chart clipping fixed, honest queue metrics (`f24cb53`) |
| 1-2, 6-7 | Home recent orders vs Orders inconsistency | Unified product-first pattern (`f24cb53`) |
| 6-11 | Orders list and detail | Terminal contradiction reconciled (`cd5442d`); compact cards (`31b588c`) |
| 7-9 | Order detail dual claim | Exact directive-example language live (`cd5442d`) |
| 12-13 | Sell list truncation | Server pagination with Load more (`ffb51fb`) |
| 14-15 | Keyboard-clipped sell feedback | Projection in action bar (`ffb51fb`) |
| 16-17 | Inventory stock list/detail | Already mobile-capable; verified, untracked pagination fixed (`ffb51fb`) |
| 18-19 | Tracked/untracked pagination | Independent state machines, 61/61 e2e traversal (`ffb51fb`) |
| 20, 54 | More page | Duplication removed, brand footer (`ac244c8`) |
| 21, 53 | Profile (old) | Personal profile redesigned (`ac244c8`) |
| 22 | More menu list | Icon dedup, deep links (`ac244c8`) |
| 23-25 | Products list | Compact product cards (`31b588c`); guided readiness on detail (`e67ee6a`) |
| 25-28 | Fulfillment list/detail | Product-first transformation (`d12df2e`) |
| 29-33 | Payments list/detail/summary | Amount-first, per-order semantics (`e3b6de6`) |
| 34-36 | Notifications | Single action ownership, persistent urgency (`497c775`) |
| 37-41 | Staff list/detail/invite | Identity fallback, role labels (`90f72da`), compact cards (`31b588c`) |
| 42-47 | Activity log list/detail | Human-language transformation (`b32a2bf`) |
| 48-49 | Settings store identity/legal | Settings directory decomposition (`ac244c8`) |
| 50-52 | License documents | Type grouping, collapsed history (`ac244c8`) |

No page is unexamined. Pages showing surfaces already correct (sign-in
brand, inventory detail composition) are explicitly dispositioned as
verified-unchanged rather than silently skipped.

## Full regression verdict

| Suite | Result |
|---|---|
| Typecheck: merchant, storefront, admin, api, contracts, ui | green |
| merchant-dashboard tests | 241/241 |
| storefront tests | 265/265 |
| admin-panel tests | 313/313 |
| ui tests | 40/40 |
| api full fan-out (final run) | 128/128 files, 1108/1108 tests green |
| Production builds: merchant, storefront, admin | green |

### Non-deterministic flake investigation record

The first full fan-out produced 3 failures; the identical tree re-run green
at 1108/1108. Evidence that these are the platform's documented pre-existing
flake class, not regressions in this diff:

1. Both suspect specs pass in isolation on this branch (22/22).
2. The failing paths (cart session creation, fulfillment transition mutations,
   concurrent authorization-context propagation) have zero overlap with this
   diff, which touches only additive read-path mappings and UI. Verified by
   diff inspection: no changes to auth-context, RLS, guards, interceptors, or
   transaction infrastructure anywhere in the branch.
3. The identical failure signature (fulfillment e2e non-deterministic 401/404
   in full-suite runs, passing in isolation) is documented as a pre-existing
   flake in `docs/implementation/tasks/phase-18-merchant-pilot-release-1/P07-release-readiness.md`
   and `P03-order-events.md` from a prior release investigation, with the
   instruction that any recurrence be treated as security-relevant triage.
4. `e2e/search-postgres.e2e.spec.ts` concurrent-context timeout was reproduced
   on the dev baseline earlier in this program, independent of this branch.

Per the release-readiness instruction, this recurrence is recorded here for
post-release triage rather than retried away: the authorization-context
propagation hazard deserves a dedicated root-cause investigation with
response-body capture instrumentation.

## Verification matrix evidence

| Dimension | Result |
|---|---|
| Widths 320, 375, 390, 414, 430px | zero horizontal overflow on home, orders, products, payments, staff (Chromium) |
| Landscape 844x390 | zero overflow, charts render |
| Tablet 768x1024 | zero overflow, navigation intact |
| WebKit 390px | dashboard renders, floating bell present and visible |
| Dark theme | zero overflow on home, orders, payments, settings; dark tokens confirmed applied |
| Keyboard focus | 8/8 tabbed elements show visible 1px ring treatment |
| Long stress strings | catalogue fixtures and order cards wrap without overflow (320px frame specimens) |
| Upload pipeline | real PNG verified end-to-end: bytes transferred through proxy, image loads at natural 64px width |
| Hydration | production build zero warnings on home, search, cart; dev warning is upstream artifact with zero user impact |

## Deferred or decision-gated items, honestly stated

1. Terminal-order fulfillment enforcement: proposal written, operator
   decision required (`docs/architecture/order-fulfillment-transition-proposal.md`).
2. Legacy inconsistent order totals: flagged honestly in presentation;
   no repair without explicit approval, per directive.
3. Custody drift on five rows: conversion defect fixed for new writes;
   existing rows remain as recorded. Repair options need a decision.
4. Platform admin deep redesign: verified shell only; the largest
   remaining surface.
5. Storefront cart/checkout mobile composition: not yet re-reviewed this
   iteration.
6. Guided product creation wizard: readiness guide shipped instead of a
   step wizard; creation already covers identity, price, VAT, stock.
