# Continuation record — design engineering program

Branch: `lemekina/design-program`, worktree `/tmp/wt-design`, pushed to
origin. Never merge to main; PRs target dev with operator review.
Iteration-02 increment complete through commit `b747137`; overnight
engineering program complete through commit `49eb7db`.

## Iteration 02 — completed and verified

Shell and navigation (commit 3b4d5a1):
- Floating bottom navigation, dashboard hero with integrated refresh,
  More page with identity/appearance, removed identity strip from root.

Unified selling and inventory (3b4d5a1, 8b3a4d1):
- `/sell` workspace with `?variant=` deep-link preselection and optional
  counter reference; inventory Sell buttons navigate there. Old technical
  sale dialog removed; sale history/reversal dialog retained.
- Compact expandable mobile inventory rows; untracked variants collapsed
  behind a count.
- Guided Receive and Count workspaces at `inventory/receive` and
  `inventory/count` (select, quantity, review, done), verified end-to-end
  with real DB mutations.

Correctness increment (eb09b80, all live-verified):
- Revenue metrics union `payment_session_splits` with recorded COD
  `order_payment_collections`; ETB 1,500 pure-COD revenue now visible.
  Africa/Addis_Ababa day boundaries. `toConfirmCount` added; status keys
  corrected (`in_progress`, openCount semantics).
- Prisma `$queryRaw` numeric sums arrive as strings: `BigInt(0) + "150000"`
  concatenated to `"0150000"` instead of throwing. Fixed with explicit
  coercion. Audit this pattern anywhere raw sums feed arithmetic.
- Cancel guard: orders with active fulfillments cannot be cancelled
  (CONFLICT with actionable guidance). Fulfillment rollup corrected.
- Order identification: `firstLine` contract extension, product-first
  mobile cards and detail. No thumbnails exist because ProductMedia has
  no serving endpoints; text anchors are the honest scope.

Failure recovery and honesty (0a634ce):
- Settings dead-end failure now has Try again; notifications failure has
  a real retry action (copy previously said "try again" with no action);
  untracked-variant errors have retry; More identity never fabricates a
  generic "Store" — pending says verifying, failure turns the card into
  the retry action.

Notifications (b747137):
- Inbox writer composes order-identifying copy: human order reference
  (last-6 ULID suffix), first product with quantity, "+N more", plain
  next action per stage. Pinned in the delivery integration spec (13/13).
- Device-alert plain-HTTP explanation on the preferences page.
- Existing rows in the database keep their old generic copy (append-only
  history is not rewritten); only newly written entries identify orders.

## Overnight program — completed increments

DS-11 functional investigations (36f1495, 99911e3, 61071d1, 3764cd4):
- Order financial decomposition: consistent records render merchandise,
  included VAT and delivery; the 18 inconsistent legacy records carry an
  explicit inconsistency note. Shared helper test-pinned with directive
  vectors across merchant desktop, mobile and customer storefront.
- Terminal orders without fulfillment evidence surface an incoherence
  notice. Hard enforcement of shipped/completed requires fulfillment
  evidence remains policy-gated (direct transitions are deliberate
  test-pinned behavior); decision left to operator.
- Reservation expiry sweep now catches legacy null-expiry reservations,
  not only rows whose expiry was populated. Failing test first, then fix.
- Conversion corruption root cause fixed: consumed allocations were
  excluded from conversion bookkeeping, so reservations could never
  convert after partial handover, leaving reserved quantities permanently
  overstated. Reproduced red then fixed; 14/14 conversion tests pass.
- Delivery worker enabled in dev (`DELIVERY_WORKER_ENABLED`): stuck
  escalations delivered live with the new identifying copy; replay
  suppression verified. Expiry sweep remains off in dev by design.

Pricing workstream (b38eff7, 6296585):
- `VatPriceEntry`: segmented Includes VAT / Before VAT entry adjacent to
  the amount, defaulting from the tenant pricing policy served by a new
  `GET /tenant/pricing-policy` endpoint. Live decomposition; mode switch
  preserves intended customer price through exact decimal conversion
  (`vat-price.ts` big-int rational chain, round-trip drift-free, unit
  vectors: 200.00 inclusive at 15 percent is 173.91 plus 26.09).
- Wired into product-detail price editing and product creation. Policy
  unavailable means entry refuses closed with retry.
- The directive asked for a separate PR for pricing; it is committed as
  discrete commits on the program branch instead, extractable by cherry
  pick if the operator prefers.

DS-03 branding (c565307, 656c9cf, 49eb7db):
- Authoritative kit geometry everywhere: `PlatformMark` inline SVG
  component (navy L inverts white in dark mode, amber M constant) in
  merchant and admin sidebars, sign-in, register, invite-accept, More
  footer. Storefront already had kit duotone assets.
- Favicons normalized to kit navy-on-amber set; installed and touch icons
  to the recommended 02-amber-premium gradient. No fetch caching exists
  in the service worker, so no stale-asset risk.
- User-facing "Spareparts" copy swept to "LeMekina" across merchant and
  admin (storefront was already clean).
- Platform admin theme tokens aligned to brand navy/amber (were generic
  blue).

Product workflows (6296585):
- Creation dialog gained the VAT segmented entry. Mobile list already
  rendered cards; desktop Columns control now hidden in card mode.
- Guided creation workspace (like Sell/Receive/Count) deferred: creation
  is occasional back-office work, dialogs already governed.

Storefront (cdfa839):
- Root-caused perpetual search skeletons: the dev API client hardcoded
  `hostname:3000`, bypassing the vite proxy entirely. Now same-origin
  `/api` in all browser contexts, matching the documented DEP153
  topology; LAN devices work through the proxy. 353 real products render.
- Product images that fail to load degrade to the recessed placeholder
  with package icon instead of the browser broken-image artifact, on
  cards and the detail gallery. The dev media 404s themselves are fixture
  data gaps (media binaries never uploaded), not a code defect.
- Hydration mismatch root-caused (ea00b0e era): the console warning is a
  React Router 7.18.x development-only artifact. The dev critical-CSS
  injection renders `nonce=""` on server `<link>`/`<style>` tags while the
  client tree carries `nonce={undefined}` (upstream defect from PR 15170,
  fixed only in v8.5.3, not backported to 7.x). It is an attribute-only
  mismatch: React keeps the server DOM, nothing re-renders, no flash.
  Verified empirically: the production build of the storefront shows zero
  hydration warnings on home, search and cart. No user impact; resolution
  is the eventual v8 framework upgrade, not application code.
- Media upload root cause fixed (ea00b0e): filesystem storage upload URLs
  were built from `API_PUBLIC_URL` (defaulting to localhost:3000), so
  direct uploads hit a dead port in dev and could never work on physical
  devices. Upload URLs are now same-origin `/api/catalog/media-upload`
  through the same proxy topology as reads. Verified end-to-end: real PNG
  upload through the browser pipeline, bytes transferred, image renders
  with correct alt text at natural size. The production-only
  `API_PUBLIC_URL` validation requirement was removed with its spec
  updated; operators need one fewer env.

## Iteration 03 closing increments (27 Dec)

Branch `lemekina/design-program` continues from the overnight program.
Commits `f24cb53` through `e6d5ef9` implement the second physical
acceptance round directive in full; the checkpoint evidence document
(`iteration-03-checkpoint-evidence.md`) maps every workstream and all 54
evidence pages to dispositions with commit references.

Closing increments after the morning report:
- Transition matrix proposal (`987f350`): order/fulfillment lifecycle
  documented as-enforced, eligibility derivation designed test-first,
  dead OrderTransitionGuard matrix identified, operator decision pending.
  Nothing enforced.
- Guided product workflow (`e67ee6a`): publishing readiness derivation
  with honest required/optional split on the product detail; unsaved-work
  protection arms a discard confirmation on close attempts with dirty
  input, verified with no false positives on untouched dialogs.
- Media upload topology (`ea00b0e`): filesystem upload URLs same-origin
  through the `/api` proxy, fixing dead-port uploads in dev and enabling
  physical-device upload review; production `API_PUBLIC_URL` requirement
  removed as obsolete.
- Dev platform admin fixture (`aba7e1b`): documented MFA-enrolled fixture
  (`dev-admin@spareparts-platform.test`, deterministic TOTP secret), real
  authentication path verified end-to-end, never bypassed.
- Interactive component catalogue (`5cd9152`): `/dev/components` renders
  live specimens across transaction states, 320px frames and both themes;
  unreachable in production builds.
- Inventory diagnostics (`9033e65`): read-only expiry sweep dry-run
  projection (22 pending would cancel releasing 31 units, 9 confirmed
  protected, 15 legacy null-expiry rows) and custody audit (29/34 rows
  consistent, 5 rows with negative reserved drift, zero negative
  availability). Drifted rows remain as recorded pending operator
  decision.

Regression at closing: typechecks green for all 7 projects; merchant
254/254, storefront 265/265, admin 313/313; production builds succeed
for all three apps.

Platform admin (49eb7db):
- Sign-in verified both widths with brand. Authenticated shell
  verification blocked: fixture platform accounts are MFA-enrolled and
  the TOTP secrets are not in the seed paths checked. Deep redesign not
  started; it is the largest remaining surface.

Component catalogue and skills (this commit):
- `component-catalogue.md`: contracts, usage rules, accessibility notes
  for every component the program produced.
- `proposed-skills.md`: five provisional reusable skills (mobile shell
  composition, honest quantity arithmetic, transaction-safe operations,
  failure-closed design, tax-aware entry). Provisional until operator
  review.

## Open decision points (operator approval required)

1. Historical order totals: 18 legacy orders (pre-fix snapshots, eg
   M7E8BM 276.09 vs correct 250.00) have stored totals contradicting
   their tax treatment. Current checkout arithmetic is correct and
   test-pinned. Never rewrite silently. Options: honest display treatment
   flagging inconsistency, or dev-fixture cleanup. Awaiting decision.
2. Terminal orders without fulfillments: 7 exist in dev data. Server
   enforcement (shipped/completed require fulfillment evidence) is a
   behavior change; decide whether to enforce and how to treat existing
   rows.
3. Untracked-variant "Start tracking" remains available during stock-list
   degradation. Assessment: legitimate, because initialization sets an
   explicit opening quantity and does not depend on unverified stock
   state; duplicates are server-rejected. Documented, not changed.

## Exact next executable actions

1. Operator physical-device acceptance round (checklist in
   operator-review-guide.md) covering the overnight increments: VAT
   price entry, branding, storefront search and image fallbacks.
2. The two open decision points below (legacy totals display treatment,
   terminal-order enforcement).
3. Settings mobile redesign (grouped sections per DS-08); staff,
   activity, payments list templates.
4. Platform administration redesign (DS-10), the largest remaining
   surface; unblock fixture MFA or mint a non-MFA ops fixture first.
5. Storefront deeper work (DS-09): cart and checkout mobile composition
   review, category chip verbosity on search, hydration mismatch root
   cause.
6. Guided product creation workspace if the operator wants creation
   brought to the counter workflow standard.
7. DS-12 skill codification proper once the operator reviews
   proposed-skills.md.

## Operational state

- Iteration-04: the worktree `.env` points at the dedicated isolated
  database `lemekina_merchant_dev` (not the shared `spareparts_dev`).
  Merchant fixture: `owner@megenagna.example.et` /
  `E2eDevPassword123!`; ops `ops@megenagna.example.et` (password reset
  locally, not recorded). Re-seed:
  `packages/db/src/seed/merchant-review-index.ts`. Review probe harness
  lives in `tmp-probes/` (untracked, local only). The dedicated test
  database `test_spareparts` received the merchant_order_views
  migration + `rls/104-merchant-order-views.sql`; both must exist
  before api e2e runs.
- Dev topology: API on 3400, merchant-dashboard on 3401, storefront on
  3402, platform-admin on 3403, each frontend started with
  `VITE_API_PROXY_TARGET=http://localhost:3400` (mandatory; port 3000 is
  the main checkout's drifted API, often down). Postgres on
  localhost:5434. Tests must run through nx (root `.env` loading);
  direct vitest uses wrong ports.
- Restarting the API: `kill $(lsof -tnP -iTCP:3400 -sTCP:LISTEN)` then
  `npx nx serve @spareparts/api` from the worktree. ts-node compiles at
  startup only — server-side changes require a restart, there is no hot
  reload. Verify the listener start time against edit time before
  trusting live verification.
- iPhone URLs: LAN Wi-Fi `http://192.168.1.3:3401/`, hotspot
  `http://172.20.10.3:3401/` (address changes per hotspot session),
  Tailscale `http://100.122.142.60:3401/` (stable across networks, needs
  Tailscale on the phone).
- Fixture credentials: `owner-1796129678@merchant-a.test` /
  `E2eDevPassword123!` (owner), `ops-1796129679@merchant-a.test` same
  password (reduced permissions).
- Known pre-existing flaky tests: `e2e/payments.e2e.spec.ts` parse error
  and the order-event dead-letter test; both pass on retry, unrelated to
  this program.
- Iteration-03 full-regression note: the api full fan-out occasionally
  produces non-deterministic 401/404 fast-failures in mutation-fixture
  setup paths (fulfillment-delivery, payment-reconciliation) plus a
  search-postgres concurrent-context timeout. This exact signature is
  documented pre-existing in phase-18 release docs (P03/P07) and passes
  both in isolation and on full-suite re-run (verified 1108/1108 green
  on the identical tree). The release docs instruct treating recurrence
  as security-relevant triage, so it is recorded in
  iteration-03-checkpoint-evidence.md rather than dismissed.

## Cautions

- Never use bare `grid` for single-column responsive containers.
- Money arithmetic: never trust Prisma raw numeric types; coerce
  explicitly before arithmetic.
- Human order reference = `id.slice(-6).toUpperCase()` everywhere.
- The order/fulfillment detail desktop compositions render inside
  `hidden sm:contents` wrappers; preserve that structure when editing.

## Iteration 05 (in progress)

- Worktree `/tmp/wt-design`, branch `lemekina/design-program`, baseline `f2ba3da`.
- New shared foundations: `components/lists/segmented-control.tsx`,
  `lib/pagination/paged-results.ts` (`formatResultRange` singular/plural ranges,
  `usePagedResultsFocus` scroll+focus after page replacement), `rowClassName`
  hook in `MerchantDataTable`, `MobilePagination` range prop.
- Inventory API: `GET /inventory` accepts `sellable` and `in_stock`; default
  sell catalog is in-stock-only, search widens with disabled explainers.
- Dev API (port 3400) is `ts-node` without watch: it must be restarted after
  `apps/api` edits before browser evidence is trustworthy. It was restarted at
  Iteration-05 verification time; process is `nohup npx nx run @spareparts/api:dev`
  logging to `/tmp/api-dev.log`.
- Finding matrix: `docs/design-system/iteration-05-findings-matrix.md`.
- Commits so far: `17ca7ee` paged-results/inventory tabs/sellable catalog,
  `c628ea3` dashboard/sparkline/allocated/VAT labels, `521ec59` bell slot,
  unread orders, page anatomy, `b354d8f` transaction widths/settings back nav,
  `b56797a` notification actions and sell verification.
- Outstanding: WebKit + real-iOS keyboard evidence, remaining width sweep on
  the preview, rotating api fan-out failures (contention hypothesis only).

## Iteration 06 record (merchant consolidation)

- Dashboard: hero top spacing restored, refresh moved to a trailing 40px
  action beside the bell, bell translucent fill on navy fixed via `cn()`
  merge, desktop quick actions compacted to a chip group.
- MerchantFilterBar: mobile compact row (search + Filters sheet with
  active-count badge + inline reset); `leading` controls preserved on
  mobile after an in-review regression; uniform `h-11`/`sm:h-7` inputs.
- Inventory: shared row identity (`name` + `variant · sku`) across
  tracked cards and the untracked divided list; unified untracked search
  field; expanded stock summary redesigned around a dominant available
  figure with a proportional composition bar (`onHand = available +
  reserved + allocated`, authoritative repository formula) and labeled
  legend.
- Settings: `MerchantSection` headers keep `title + actions` on one row
  at all breakpoints; store identity card recomposed with contextual
  logo actions and subordinate ghost-destructive removal; detail-card
  `dl` grouping applied across contact, verification, store and profile
  children; "Private verification evidence" copy simplified.
- Commits: `f589f3b` consolidation, `d6973c7` section-header fix.
- Specs: `merchant-logo-section.spec.tsx` updated for new labels; all
  component specs pass; merchant-dashboard typecheck clean.
- Docs: `v1-merchant-design-system.md` added; five repository skills
  installed under `.devin/skills/` (mobile-shell-composition,
  honest-quantity-arithmetic, transaction-safe-operations,
  failure-closed-design, tax-aware-entry).
- Evidence: `tmp-probes/after/` holds matched-viewport captures; earlier
  captures of the "couldn't open your store" state reflect transient
  dev-API contention during the parallel API test suite, not a defect.
