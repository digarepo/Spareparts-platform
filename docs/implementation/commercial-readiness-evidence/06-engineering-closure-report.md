# Engineering closure report — Iteration 06 (evidence extraction)

## 1. Branch and PR state (preserved, nothing merged)

| Branch | Worktree | HEAD at closure | PR |
|---|---|---|---|
| `lemekina/design-program` | `/private/tmp/wt-design` | (see `git log` in package; HEAD contains iteration-06 UI work + this evidence package) | #186 OPEN → dev |
| `lemekina/api-test-determinism` | `/private/tmp/wt-testfix` | `f5c62d4` (suite-I reclassification) | #187 OPEN → design-program (stacked) |

Both PRs are preserved open and unmerged per directive. No deploys, no
Docker pruning, no database deletion, no Cloudflare or DIGA changes were
made.

## 2. Full-suite failure record (accurate, cause not overclaimed)

Full suite run I (wt-testfix, fan-out across all test projects):

- **4 files / 11 tests failed of 1115**; 1104 passed.
- Failure shapes, exactly as observed:
  - `fulfillment-delivery.e2e.spec.ts`: 7 × 15-second test timeouts.
  - `checkout-journey.e2e.spec.ts`: 2 × 401 responses on cart-session
    requests (`x-cart-session` header path).
  - `payments.e2e.spec.ts`: 1 × 404 on a webhook POST.
  - `customer.integration.spec.ts`: 1 × ETIMEDOUT.
- **Zero assertion failures.** None of the failures are in the surface
  modified during iteration 06 (order-event completion clocks, tenant RLS
  boundaries). The 78 tests in the touched surface passed inside the same
  run I.
- The 4 failed files, rerun in isolation on the same host minutes later:
  **33/33 tests passed.**

Interpretation, deliberately bounded:

- **Established:** the failures are sensitive to execution conditions.
  They appear in full fan-out runs and do not reproduce in isolation.
- **Not established:** the underlying cause. No direct evidence
  (resource measurements, memory/CPU/connection saturation captures) was
  collected during run I, so host contention or resource starvation is a
  plausible hypothesis only, not a confirmed cause. The hardening ledger
  (`docs/engineering/api-test-determinism-hardening.md`, commit `f5c62d4`)
  records exactly this framing.
- No unbounded investigation was started; no test was weakened; no
  automatic retries were introduced.
- Recommended first diagnostic if a future full run reproduces the
  pattern: capture host memory, CPU and PostgreSQL connection counts at
  failure time before attributing a cause.

## 3. Visual capture completion

The transient "couldn't open your store" error that corrupted some
after-captures during suite-I load was itself execution-condition
sensitive (dev API store-scope resolution unavailable under DB load); it
cleared after the suite finished and was not investigated further.

Captures retaken on the live dev server (port 3411) after suite I:

- `tmp-probes/after/settings-store-390.png`, `settings-contact-390.png`,
  `settings-verification-390.png`, `settings-profile-390.png` —
  settings redesign verified (identity card composition, Edit in card
  header row, detail-card `dl` grouping).
- `tmp-probes/after/orders-{320,390,1337}.png` — compact filter chrome,
  segmented control restored above the compact search row (a regression
  introduced mid-iteration, caught by capture review, fixed before
  commit).
- `tmp-probes/after/inventory-expanded-390.png` — dominant available
  figure + proportional on-hand composition bar.
- `tmp-probes/after/dashboard-*.png` — hero spacing, refresh separation,
  compact desktop actions.
- `tmp-probes/after/dashboard-dark-390.png`, `orders-dark-390.png`,
  `settings-store-dark-390.png` — the previously missing dark-mode pass.
  Verified: bell and refresh render as translucent white controls on the
  navy hero in dark mode; the notification badge (semantic `bg-notification`)
  is legible; no dark-mode regression found.

Capture evidence is preserved in the worktree at
`/private/tmp/wt-design/tmp-probes/` (before/ and after/ trees), which is
gitignored by design; the directory itself is part of the preserved
engineering evidence.

## 4. Environment preservation record

| Asset | State |
|---|---|
| Preview `review-merchant.lemekina.et` | running from wt-design, serving a digest-pinned build of iteration-06 HEAD, all 28 verify-preview checks passing at last verification |
| Dev servers (API 3400, preview 3401, merchant 3411) | running from wt-design |
| Worktrees wt-design / wt-testfix | intact, dirty only with this evidence package (design) |
| Test fixtures, staging database, Docker resources | untouched |
| DIGA production, Cloudflare | untouched |

## 5. What this closure deliberately does not do

- No new commercial functionality, architecture, or business decisions.
- No classification of any capability as commercially operational on the
  strength of code or tests alone (see documents 02 and 04).
- No merging, deploying, or provider contact. Payment credentials
  previously exposed in chat are recorded as requiring rotation
  (document 04) — a finding, not an action taken.

## 6. Readiness for the next program

The evidence package (documents 01–05) identifies, without advocacy:

- Implemented and externally verifiable: catalog→cart→checkout→order→
  fulfillment→delivery/pickup lifecycle, COD collection, payment session
  machinery with Chapa/Telebirr adapters, escrow control state machine,
  reconciliation machinery, notification channels.
- Verified-but-incomplete: payment provider real-world proof (no sandbox
  checkout ever completed end-to-end; Telebirr smoke reached token +
  signed query only), delivery pricing (flat only), settlement execution
  (states modeled, no ledger), returns (shipment-level only).
- Absent with no architecture: settlement execution, commissions,
  disputes. Absent with architecture: customer returns and refunds
  (380-domain-al), fraud detection.
- Decision-required: checkout payment-mode policy (Release 1 is COD-only
  by decision, not by capability absence), confirmation-policy activation,
  credential rotation, live-provider verification path.
