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
| DS-05 | Mobile shell + navigation | pending | | prototype nav model | merchant first |
| DS-06 | Contextual actions + keyboard | pending | | prototype fit() analysis | iOS Safari constraints |
| DS-07 | Content design + terminology | pending | | prior assessment §8 + iPhone evidence | full copy audit |
| DS-08 | Merchant implementation | pending | | reference workflow list | first implementation target |
| DS-09 | Storefront implementation | pending | | | after merchant reference |
| DS-10 | Platform admin implementation | pending | | | after storefront |
| DS-11 | Functional investigations | pending | | see below | parallel workstream |
| DS-12 | Skill codification | pending | | | after reference validation |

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
