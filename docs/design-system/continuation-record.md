# Continuation record — design engineering program

Branch: `lemekina/design-program`, worktree `/tmp/wt-design`, pushed to
origin. Never merge to main; PRs target dev with operator review.
Iteration-02 increment complete through commit `b747137`.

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

1. PRICING workstream (directive: separate PR): VAT inclusive/before-VAT
   segmented price entry, authoritative rate source, conversion
   stability, decomposition labels. Largest remaining feature workstream.
2. DS-03 branding correction: LM monogram geometry navbar/footer/favicon
   across the three apps; brand kit in `/Users/feysel/Downloads/LeMekina
   Assets/`.
3. More/Settings split and mobile list templates for products, staff,
   activity, payments.
4. Product creation mobile form architecture (reference item 11).
5. Storefront (DS-09) then platform admin (DS-10).
6. DS-12 skill codification after operator iPhone feedback resolves.

## Operational state

- Dev topology: API on 3400, merchant-dashboard on 3401 with
  `VITE_API_PROXY_TARGET=http://localhost:3400` (mandatory; port 3000 is
  the main checkout's drifted API). Postgres on localhost:5434. Tests
  must run through nx (root `.env` loading); direct vitest uses wrong
  ports.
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

## Cautions

- Never use bare `grid` for single-column responsive containers.
- Money arithmetic: never trust Prisma raw numeric types; coerce
  explicitly before arithmetic.
- Human order reference = `id.slice(-6).toUpperCase()` everywhere.
- The order/fulfillment detail desktop compositions render inside
  `hidden sm:contents` wrappers; preserve that structure when editing.
