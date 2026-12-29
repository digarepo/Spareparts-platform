# LeMekina design engineering program register

Program: DS-01 through DS-12 — mobile-first interaction architecture, design
system, content standards and application-wide implementation.

Integration branch: `lemekina/design-program` (worktree `/tmp/wt-design`).
Base: `dev` at 47bfb1a (release commit e28f5c4 is an ancestor; only docs
commits separate them). Main untouched. No staging deployment under this
program.

## Authority model

- The existing application is authoritative for business rules, domain
  behavior, authz/authn, financial calculations, inventory semantics,
  fulfillment state machines, tenant isolation, audit, typography family
  and sizing, brand identity, production architecture.
- The supplied prototype (`LeMekina.zip`, analyzed in
  `docs/design-system/prototype-analysis.md`) is authoritative for
  information hierarchy, mobile layout, visual prioritization, minimalism,
  discoverability, contextual actions, bottom navigation, keyboard-aware
  interaction, progressive disclosure, operational clarity, mobile task
  efficiency, merchant-oriented language.
- The prototype's simulated business logic, simplified state machines,
  hardcoded figures and standalone architecture are NOT imported.
- Brand assets in the operator-supplied LeMekina Brand Kit are the
  monogram/color authority; the prototype mark is a temporary study.

## Workstream register

| ID | Scope | Status | Branch/PR | Evidence | Gaps |
| --- | --- | --- | --- | --- | --- |
| DS-01 | Audit + coverage matrix | in progress | this branch | prior assessment + iPhone evidence | route dispositions pending migration |
| DS-02 | Standards research + canonical docs | in progress | this branch | docs/design-system/* | source refs being compiled |
| DS-03 | Branding + tokens | pending | | brand kit analyzed | monogram correction, icon pipeline |
| DS-04 | Shared component architecture | pending | | prior assessment §6 | mobile shell components |
| DS-05 | Mobile shell + navigation | implemented, browser-verified (emulated) | this branch | merchant mobile shell with 5-tab bottom nav, keyboard-aware viewport tracking, scroll memory, permission-filtered tabs | awaiting physical-device verification |
| DS-06 | Contextual actions + keyboard | pending | | prototype fit() analysis | iOS Safari constraints |
| DS-07 | Content design + terminology | pending | | prior assessment §8 + iPhone evidence | full copy audit |
| DS-08 | Merchant implementation | in progress | this branch | see merchant reference matrix below | fulfillment, notifications, product creation pending |
| DS-09 | Storefront implementation | pending | | | after merchant reference |
| DS-10 | Platform admin implementation | pending | | | after storefront |
| DS-11 | Functional investigations | pending | | see below | parallel workstream |
| DS-12 | Skill codification | pending | | | after reference validation |

## Merchant reference implementation matrix

Verification levels: implemented / unit-tested / integration-tested /
browser-verified (emulated Chromium 390px) / awaiting physical-device /
operator accepted.

| Reference item | Status | Evidence |
| --- | --- | --- |
| 1. Merchant dashboard | browser-verified | hero performance card, attention queue, quick actions, recent orders; zero horizontal overflow at 390px; `ev-dashboard-final.png` |
| 2. Mobile navigation | browser-verified | bottom nav 5 tabs, Sell emphasized center, unread indicator, back behavior on task screens |
| 3. Inventory list | browser-verified | mobile cards: prominent available, on hand/reserved/allocated reconciliation strip, count evidence, visible Sell/Receive/Count actions; desktop table retained at sm+ |
| 4. Record in-store sale | browser-verified end-to-end | guided select/quantity/review/done with persistent ULID operation identity; real stock mutation verified (on hand 5 to 3); honest failure state with same-identity retry; next actions after success |
| 5. Receive stock | browser-verified (dialog rendering) | receive/reduce language alignment; full mobile dialog without overflow |
| 6. Physical stock count | browser-verified (dialog rendering) | count dialog mobile rendering verified; count evidence surfaces in list cards |
| 7. Pending order detail | browser-verified | product-first hierarchy, financial summary, contextual action bar, history/reference in progressive disclosure, destructive separated |
| 8. Pickup and delivery fulfillment | browser-verified | product-first picking workspace, contextual transition action bar, cancel separated, history in disclosure; fulfillment list mobile cards; chain verified live: confirm to fulfillment creation to picking |
| 9. Notification preferences | partially implemented | notification center already mobile-structured; text message alerts copy per content standard; Ethiopian local phone input with authoritative normalization |
| 10. Auth and service failure recovery | implemented, typecheck and unit suite green | concise recovery with progressive copyable support reference per mandate pattern; fail-closed behavior preserved |
| 11. Product creation | pending | |
| 12. Storefront product detail + checkout | pending | DS-09 |

## Defects corrected during implementation

- Grid min-content expansion defect class: implicit single-column grid
  tracks size to max-content, breaking mobile width containment. Systemic
  fix rule: never use bare `grid` for single-column responsive containers;
  use `flex flex-col` or explicit `minmax(0,1fr)` tracks. Applied to
  dashboard, inventory cards, visualization cards.
- Sale operation identity defect: `crypto.randomUUID()` is not a ULID; the
  governed mutation correctly rejected it. Corrected to the existing
  persistent-ULID pattern, now extracted to
  `app/lib/inventory/operation-identity.ts` and shared between the sell
  workspace and physical-inventory workflows.
- Copy violation: em dash removed from sell review copy.

## Domain capability gaps discovered (not design defects)

- Orders carry no human-readable order number in the contract. The mobile
  presentation derives a short reference from the authoritative ULID
  (final 6 characters). A per-tenant sequential order number is a domain
  decision; registered here as a candidate enhancement, not implemented
  under design authority.
- The operational inventory list contract does not carry product images.
  Cards use a governed fallback mark. Contract extension is a candidate
  backend enhancement.
- The tenant order list contract is privacy-safe by design and carries no
  line previews; identification relies on time, size and value. A compact
  line-summary extension is a candidate backend enhancement.

## DS-11 investigation register

| ID | Issue | Status | Notes |
| --- | --- | --- | --- |
| INV-A | Reservation expiry — DIGA pending order from Dec 23 not expired after 24h hold policy | pending | read-only diagnostics + local reproduction |
| INV-B | Inventory reconciliation — on hand 15, reserved 2, available 12 (missing unit) | pending | do not assume cause; inspect allocation/custody |
| INV-C | Notification acceptance paths on staging | pending | operator-driven device tests |
| INV-D | Transaction safety — duplicate submission handling audit | pending | order placement, stock ops, payments, uploads |

## Evidence sources captured

- iPhone review PDF (11 screens): dashboard chrome redundancy, ellipsis-only
  inventory actions, desktop Columns control on mobile, ULID-primary order
  detail, order-line ULID as picking identifier, settings scroll walls,
  technical copy in user surfaces.
- Prior assessment branch `assessment/ui-ux-design-system` (unmerged):
  74-route state matrix, UX defect register UX-001..014, consolidation
  proposals, language simplification table, definition of done.
- Prototype full source analysis: layout structure, keyboard engine,
  navigation model, workflow patterns (prototype-analysis.md).

## Operator decisions pending

None blocking initial implementation. Physical iPhone review of the
reference implementation is the next operator checkpoint.
