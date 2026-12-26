# Continuation record — design engineering program

Updated at the end of the implementation session on the merchant reference
increment. Branch: `lemekina/design-program`, worktree `/tmp/wt-design`,
pushed to origin. Never merge to main; PRs target dev with operator review.

## Completed and verified this increment

- DS-05 merchant mobile shell: bottom navigation, keyboard-aware viewport
  tracking, footer portal for contextual action bars, scroll memory,
  permission-filtered tabs. Browser-verified at 390px, zero overflow.
- DS-08 reference items 1-8 implemented and browser-verified; see
  `program-register.md` merchant reference matrix.
- End-to-end chain verified live on the mobile UI with real mutations:
  sale recorded (stock 5 to 3), order confirmed through governed dialog,
  fulfillment created, picking identification product-first.
- Operation identity machinery extracted to
  `apps/merchant-dashboard/app/lib/inventory/operation-identity.ts`,
  shared by sell workspace and physical-inventory workflows.
- Grid min-content expansion defect class identified and fixed systemically.
- Tests: `nx run @spareparts/merchant-dashboard:test` green including
  dependency suites. Typecheck green.

## Exact next executable actions

1. Fulfillment list mobile cards (currently desktop-pattern ULID cards;
   the table lives in `components/fulfillment/fulfillment-list-table.tsx`,
   route `app/routes/fulfillment.tsx` is only 115 lines).
2. Notification preferences + notifications mobile pass (routes are 321
   and 238 lines); reference item 9.
3. Auth/service failure recovery copy per DS-07 examples (reference item
   10): "We couldn't open your store" pattern with copyable support
   reference.
4. Product creation mobile form architecture (reference item 11).
5. DS-03 branding correction: monogram assets from the brand kit in
   `/Users/feysel/Downloads/LeMekina Assets/`; audit favicons, manifests,
   touch icons across the three apps.
6. DS-02 canonical documentation pages in `docs/design-system/`.
7. Storefront (DS-09) then platform admin (DS-10).
8. DS-11 investigations (read-only DIGA diagnostics first).
9. DS-12 skill codification only after operator iPhone feedback resolves.

## Operational state

- Dev servers used during verification: api on 3400, merchant-dashboard
  on 3401, LAN URL `http://192.168.1.3:3401/`. Docker infra in the main
  checkout (postgres localhost:5434). `.env` copied into the worktree.
- Probe scripts live in the worktree root (`probe-*.mjs`), untracked or
  committed as needed; screenshots in `/tmp/ev-*.png`.
- The operator review guide is `docs/design-system/operator-review-guide.md`.

## Cautions

- Never use bare `grid` for single-column responsive containers; use
  `flex flex-col` or explicit `minmax(0,1fr)` tracks.
- `useMerchantOrderQuery` currently fires with id 'none' before the
  fulfillment resolves (harmless 404); tidy when touching that surface.
- The order/fulfillment detail desktop compositions render inside
  `hidden sm:contents` wrappers; preserve that structure when editing.
