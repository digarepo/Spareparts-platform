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
