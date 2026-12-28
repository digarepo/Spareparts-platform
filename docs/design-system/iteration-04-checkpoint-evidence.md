# Iteration 04 checkpoint evidence

Merchant-experience-only round. All work on `lemekina/design-program`,
PR #186, not merged and not deployed. Evidence screenshots are in
`evidence-it04/`; the review harness scripts used to produce them live
under `tmp-probes/` (local only, intentionally untracked).

## Isolated fixture environment

- Dedicated database `lemekina_merchant_dev` on localhost:5434,
  created for this iteration. The shared `spareparts_dev` database was
  not mutated; the worktree `.env` was repointed.
- Migrations then RLS applied in canonical order.
- `MAIL_PROVIDER=log`; no real messages sent.
- Seed: `packages/db/src/seed/merchant-review.ts`
  (`merchant-review-index.ts` entrypoint). Primary tenant
  `megenagna-motor-spares` (Megenagna Motor Spares, Addis Ababa) with
  owner `owner@megenagna.example.et` and staff
  `ops@megenagna.example.et`; isolated secondary tenant
  `ayat-auto-supplies`. 91 tracked items, 79 untracked variants, 128
  part numbers, real media and tenant logo: every 61-item fixture floor
  exceeded.
- Ten order flows driven through the real API (create, pay, confirm,
  progress, deliver, cancel paths) so derived rows are
  invariant-correct.
- The ops password is deliberately not recorded; it was reset locally
  in the isolated database only (Argon2id, one credential row) to
  verify cross-staff isolation.

## Delivered changes

1. Per-staff order view persistence: `MerchantOrderView` (tenant,
   order, account), migration + RLS, `lastViewedAt` on the tenant order
   contract, `New` cue on mobile and desktop lists, list invalidation
   after detail reads, Orders bottom-nav attention dot.
   Verified: owner opened 6 orders leaving 4 `New`; ops saw all 10
   unviewed and recorded its own timestamp. Pinned by
   `tenant-orders.e2e.spec.ts` ("records order views per staff account
   without leaking between accounts"). Retry-safe via upsert.
2. `MobileShell` visual-viewport fix: explicit fixed box sized to
   `visualViewport`, single scrollable main region. Reversed-scroll
   investigation used real touch input on the two genuinely
   overflowing settings routes; direction is correct and overscroll is
   bounded after the fix.
3. Expanded inventory card: on-hand/available/reserved/allocated with
   unit labels, reconciliation, last count, count history, recent
   physical-sale movements, governed reversals.
4. `/products/new` addressable creation page: contextual action bar
   with Cancel and Create, 16px inputs, keyboard-compressed layout
   verified, dirty-draft protection via `useBeforeUnload` (reload and
   close) plus a two-step Cancel confirmation (in-app navigation);
   framework `useBlocker` is inert under React Router 7.18.5
   framework mode and `unstable_usePrompt` did not fire either, so the
   honest pattern above was used. Verified journey: create, land on
   detail, Draft status with publish guidance.
5. VAT literal input (supersedes iteration-03 conversion): the typed
   number never changes when toggling interpretation modes; the label
   states the active interpretation. Shared `order-receipt` renders
   subtotal, VAT, the total/rule line, delivery, and grand total on
   both detail compositions.
6. Pricing/schema isolation: migration + RLS + contract + repository
   committed separately (`19c8910`); pricing/VAT slice isolated in
   `1a85bb0`; follow-on spec coverage in `65588f2`.

## Verification evidence

- Baselines for all 34 routes at 414x896 in `evidence-it04/` plus
  interaction screenshots for the changed surfaces.
- API verification of view persistence with two real authenticated
  staff accounts against the running server.
- Merchant dashboard suite: 43 files, 254 tests green.
- `tenant-orders` e2e: 9/9 green including the new isolation spec
  (the test database required the new migration + RLS first; both
  applied canonically).
- Stale-serving note: a `vite preview` process briefly held port 3401
  serving an old bundle; identified via listener start times, removed,
  and the dev server rebound to 3401. Running services were re-verified
  against HEAD before evidence capture.

## Known pre-existing issues (unchanged this iteration)

- Full api fan-out this iteration: 1107/1109 on first run; the two
  failures (fulfillment-delivery fixture fast-failure returning a 301
  during shipment setup, and the search-postgres concurrent-context
  timeout) match the non-deterministic signature documented in
  iteration-03 evidence and the phase-18 release docs, have zero
  overlap with this diff, and both specs pass in isolation (30/30).

## Preview reconciliation (iteration-04 continuation)

- Preview rebuild mechanism: `tmp-probes/preview-refresh.sh` (local-only)
  builds the committed HEAD, writes `build-info.json` (commit,
  shortCommit, builtAt, dirty) into `build/client`, installs the
  preview-only `/__review` harness, and restarts `vite preview` on 3401
  via `/tmp/merchant-preview.config.mjs` (SAMEORIGIN framing, /api proxy
  to 3400). Port 3411 remains the independent dev server.
- Reconciled reviewer discrepancies: the prior preview was a stale
  `vite preview` bundle on 3401; the committed source already contained
  `/products/new`, literal VAT reinterpretation and replacement
  pagination. Live API fixture totals are 82 tracked / 81 untracked,
  matching the reviewer; the earlier 91/79 report described an older
  fixture state.
- `/__review` responsive harness: same-origin iframe with viewport
  presets (320x568, 375x812, 390x844, 414x896, 430x932, 768x1024,
  Desktop), portrait/landscape switching, live dimension indicator and
  the served build identification. Preview-only; not in production
  artifacts.

## Desktop density and identity corrections (continuation)

- Shared `MerchantDataTable` column meta gained `maxWidth`; table-auto
  expansion of unbounded text columns was the shared cause of the
  measured overflows (inventory 1395px, payments 1232px, staff 1266px,
  fulfillment 1091px inside a 1036px scroller at 1366px viewport).
- Orders, fulfillment and payments now lead with product/order-first
  human references (`Order ABC123`, `Payment DEF456`, `Job GHI789`)
  matching the mobile convention; raw ULIDs no longer head the lists.
- All five operational tables measured fitting the 1036px container at
  1366px after compact density + capped columns. The inventory
  `Updated` column was removed; last-updated evidence remains in item
  movements and sale history.

## Semantic color restoration evidence

- Source-of-truth comparison against `8abfa67` (semantic unification
  commit): light `--destructive oklch(0.52 0.17 25)`, warning pair,
  `--status-success/-warning` restored verbatim; brand navy/amber kept
  in separate tokens (`--primary`, `--brand-gold`, `--chart-*`).
- New pairs added for surfaces that previously inherited arbitrary
  foregrounds: `success`, `info`, `notification` (alias of the
  destructive pair) with explicit `*-foreground` counterparts in both
  themes.
- Notification bell badge: explicit `bg-notification` /
  `text-notification-foreground` pair, 18px min-height/min-width,
  semibold tabular numerals, `99+` clamping, hidden at zero; measured
  against both themes by `app/lib/semantic-contrast.spec.ts`
  (computed-luminance WCAG assertions on every semantic pair).

## Regression verdict (second full fan-out)

- Second full `@spareparts/api:test` fan-out: 1107/1109 again, but the
  failing pair rotated: `e2e/payment-sessions.e2e.spec.ts`
  (`GET /checkout/quote` 404 in fixture setup) and
  `e2e/physical-inventory.e2e.spec.ts` (expected 404, received 401 on a
  cross-tenant probe). Neither overlaps this diff.
- Both newly failed specs pass in isolation (2/2 files, 5/5 tests).
- Honest interpretation: the suite is not a stable green. Api spec files
  already serialize (`fileParallelism: false` in `apps/api/vitest.config.ts`
  with global truncation in `test/setup.ts`), so the residual cause is
  shared-execution resource contention during the nx fan-out (concurrent
  dependency-project tasks plus live dev services against the same
  Postgres/Redis hosts), with the failing spec rotating between runs
  rather than any single spec being defective. Assertion-level diagnosis
  requires capturing the offending request mid-failure; no assertions
  were weakened and no silent retries were applied.
- The full fan-out is therefore reported as 1107/1109 with rotating
  non-deterministic failures, not as green.
