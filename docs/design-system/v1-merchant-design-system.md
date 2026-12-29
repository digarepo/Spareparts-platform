# LeMekina merchant design system — version 1

Status: ratified foundation at the close of Iteration 06. This document
consolidates the verified patterns of the merchant application into a
single reference. `principles.md` remains the canonical authority for
mandated operating principles; `component-catalogue.md` records component
contracts; this document is the pattern layer between them.

Candidate patterns remain provisional until operator acceptance.
Patterns requiring physical-device validation are marked
**device-pending**. Deferred items live in the design backlog, not here.

## 1. Design principles

The mandated principles in `principles.md` are unchanged. The iteration
adds three commitments verified against the served application:

1. Results first: on any list surface, the first result is reachable
   without scrolling past stacked filter chrome. Secondary controls
   collapse into a single disclosed surface on mobile.
2. One action row per section: section-level edit or management actions
   sit on the same line as the section heading at every breakpoint, so
   the action's scope is visually unambiguous.
3. Decomposition over decoration: numerical summaries (stock, money)
   decompose into their authoritative components with proportional
   indicators, never decorative cards or invented formulas.

## 2. Typography hierarchy

- Page title: `text-xl`/`text-2xl` semibold; `eyebrow` kicker uppercase
  `text-xs` muted for section context.
- Section heading: `text-sm`/`text-base` semibold (`MerchantSection`).
- Row identity: `text-sm` font-medium, `line-clamp-2 break-words`.
- Secondary row line: `text-xs text-muted-foreground` — variant, SKU,
  references joined with `·`.
- Numeric emphasis: `tabular-nums` mandatory; dominant figures
  `text-xl`–`text-2xl` semibold, unit labels in muted `text-xs`.
- Field labels: `text-xs font-medium text-muted-foreground` above the
  control.

## 3. Spacing

- Page content gutter: `px-4` mobile, wider at `sm`+; the mobile shell
  owns safe-area insets (`env(safe-area-inset-*)`), pages never
  re-implement them.
- Card stack rhythm: `gap-2.5`–`gap-3` between result cards; `gap-3`–
  `gap-4` between sections.
- Card padding: `p-4` content cards; `p-6` centered state cards.
- Sidebar group separation: `space-y-6`; group label `text-[0.625rem]`
  uppercase tracking-wide muted.

## 4. Color and semantic tokens

- Brand navy (`bg-primary` family) and brand amber (`bg-brand-gold`,
  `bg-notification`) are reserved for identity, primary actions and the
  notification badge — never for status semantics.
- Status colors are semantic only: success green, warning amber-orange,
  destructive red, neutral muted (`Badge` variants). Status always
  carries a text label; color alone never conveys meaning.
- Controls on the navy hero use translucent surfaces:
  `border-transparent bg-white/15` with a near-white foreground
  (`oklch(0.97 0.004 248)`). When overriding component backgrounds via
  `className`, merge through `cn()` — plain string concatenation lets
  base classes win depending on stylesheet order.
- Destructive actions: `bg-destructive/10 text-destructive` for filled
  treatment; subordinate destructive affordances (logo removal) use a
  small ghost-destructive control with a required-reason confirmation.

## 5. Responsive layouts

- Mobile is the primary surface; `sm:` (≥640px) and `lg:` (≥1024px)
  progressively compact to desktop density (inputs `h-11` → `sm:h-7`,
  buttons `min-h-11` → `sm:min-h-7`).
- The shared mobile/desktop split for lists: a card list below `sm`,
  a data table at `sm`+ (`hidden sm:block` / `sm:hidden`).
- Zero horizontal overflow at every supported width from 320px up is a
  necessary technical check, not a quality criterion.

## 6. Navigation

- Mobile: floating `BottomNavigation`, five items maximum, exactly one
  `aria-current="page"`; the center Sell action is emphasized but keeps
  identical semantics.
- Desktop: grouped sidebar (`MerchantSidebarNav`) — OVERVIEW /
  OPERATIONS / STORE sections, uppercase `0.625rem` group labels,
  icon + label items, `min-h-7` rows, active state via `isActive` on
  `SidebarMenuButton`; nested routes activate their parent item.
- Business identity (merchant name + logo), personal account identity
  and the platform mark stay visually separate; the platform mark lives
  in the navbar and footer only.

## 7. Page anatomy

- `MerchantPage` + `MerchantPageHeader` (eyebrow, title, description,
  actions) + `MerchantSection` groups.
- `MerchantSection` renders its header as `title + actions` on one row
  at every breakpoint; description sits under the title. Section edit
  actions are never stacked alone under the heading.
- Detail-card pattern for grouped facts: `rounded-xl border bg-card
  p-4 sm:p-5` wrapping a `dl` of `DetailItem`s; on `sm`+ the grid may
  widen to `sm:grid-cols-2`.
- Back navigation on subordinate routes: compact icon button top-left,
  then eyebrow + title.

## 8. List patterns

Shared result anatomy across orders, inventory (tracked and untracked),
products, fulfillment, payments, notifications, staff and activity:

- Card: `rounded-xl border border-border bg-card p-4` (`px-4 py-3` for
  action-dense inventory rows).
- Identity: product/entity name `text-sm font-medium` line-clamped;
  secondary line `text-xs muted` joining variant `·` SKU `·` reference.
  SKU/reference renders as plain muted text in the secondary line —
  not a mono chip.
- Trailing column: the dominant figure or status badge, right-aligned.
- Status: `Badge` variants with text labels; independent per-staff
  "New" indicators where the domain provides them.
- Actions: one primary (`Sell`-class) filled control with 2× flex
  weight beside secondary outline controls; disclosure ("Details")
  is a full-width `min-h-9` muted toggle with `aria-expanded`.
- States (shared): loading = `h-16`–`h-32` `animate-pulse` muted cards;
  error = `rounded-xl border bg-card p-6 text-center` with a filled
  `Try again`; empty = dashed or plain centered card with an icon and
  honest copy (filtered vs unfiltered states are distinct).

## 9. Tables

Desktop list surfaces render comparison data as tables (`*-list-table`),
with `meta.mobilePriority` driving column emphasis; replacement
pagination (`MobilePagination` + result-range text) is authoritative
server-side — never "load more" accumulators.

## 10. Forms

- Input heights: `h-11` mobile, `sm:h-7` desktop; price entry uses
  `text-base` (16px) to prevent iOS zoom on focus.
- Labels sit above controls as `text-xs font-medium` muted; helper text
  uses `FieldDescription` linked by `aria-describedby`; validation
  states keep `aria-invalid` + linked error ids.
- Action hierarchy: primary action `flex-[2]` filled, cancel `flex-1`
  outline, side by side (`Cancel` then `Create`), `min-h-12` in the
  pinned footer bar.
- Governed mutations require a reason (≥10 chars, disclosed as saved in
  the audit trail) and carry operation identity ULIDs for idempotent
  retries.
- Unsaved-changes protection: Cancel arm a discard confirmation before
  leaving a dirty form.
- Keyboard behavior on physical iPhone is **device-pending** until
  hardware evidence exists.

## 11. Transaction workspaces

Sell, Receive, Count and standalone product creation share the verified
composition: literal price input preservation, live VAT-inclusive /
VAT-exclusive decomposition, 16px price input, side-by-side Cancel and
Create in `MerchantMobileFooter` + `ContextActionBar`, and a disclosure
hint explaining what confirmation creates.

## 12. Receipt representation

Fixed merchant-facing vocabulary (do not rename): Subtotal, VAT, Total,
Delivery, Grand total, VAT inclusive, VAT exclusive. Money renders as
`ETB 1,234,567.00` — ISO code plus space, decimal strings end to end.

## 13. Settings

- Subordinate settings routes share the detail-page pattern: compact
  back affordance, eyebrow + title, `MerchantSection` groups with
  associated header actions, detail-cards for facts, dialogs for
  editing with reason-required governed mutations.
- Store identity: logo + name + description grouped in one card with
  the Edit action on the section row; logo Upload/Replace and Remove
  are contextual subordinate controls beneath the identity block;
  removal is ghost-destructive with reason protection.

## 14. Filtering

`MerchantFilterBar` is the single list-filter surface, URL-backed
(`q`, select keys, `<key>_from`/`<key>_to`):

- Mobile (`<sm`): `leading` controls (segmented control) on their own
  row, then one compact row — icon search (`h-11`) plus a `Filters`
  button carrying an active-count badge. Secondary filters live in a
  bottom `Sheet` with Reset and Done actions; an inline `X` reset
  appears beside the row when filters are active.
- Desktop (`sm`+): the labelled grid of all controls plus a ghost
  Reset.
- Filter state, pagination and back-navigation are URL-preserved.

## 15. Content design

- Copy explains the task or consequence in operator language; internal
  identifiers render through `CopyableId` as support references.
- Remove repeated descriptions, implementation vocabulary and
  explanations of obvious controls; keep validation requirements,
  consequential-action disclosures and legal/audit notices.
- One eyebrow per page; no redundant section headings restating the
  page title.

## 16. Accessibility

- WCAG 2.2 AA baseline; touch targets ≥40px mobile (`h-10` floor,
  `h-11` standard), `size-10` icon buttons.
- Focus rings and borders are each ≤1px and must remain visible.
- Status and semantic information never depends on color alone.
- Translucent and dark surfaces (navy hero) use explicitly light
  foregrounds; verify against the composed background, not the token.
- Reduced-motion preferences preserved; badge animation is
  decorative-only.
- Zoom is never disabled; no `user-scalable=no`.

## 17. Loading, error and empty states

Section 8 lists the shared state containers. Rules: skeletons pulse but
never masquerade as data; errors fail closed with `Try again` and honest
copy; empty states distinguish "nothing yet" from "nothing matches";
unknown counts are visually distinct from zero.

## 18. Verification standards

- Zero horizontal overflow at 320px–430px on every changed surface.
- Capture before/after at matched viewport, data and theme; compare
  related surfaces side by side (tracked vs untracked, orders vs
  fulfillment, all settings children, light vs dark).
- Physical-device checks (keyboard, touch, safe-area) are
  **device-pending** — simulator evidence does not close them.
- The review preview must serve `build-info.commit` matching the
  worktree HEAD before any operator-facing claim.

## Iteration-06 disposition

| Pattern | Status |
| --- | --- |
| Section header row at all breakpoints (`MerchantSection`) | approved (verified on dev server) |
| Filter bottom-sheet + active-count badge (`MerchantFilterBar`) | candidate, verified in Chromium at 320/390/414px |
| Proportional stock composition bar | candidate, math follows authoritative `onHand = available + reserved + allocated` |
| Store identity card + contextual logo actions | candidate |
| Detail-card `dl` grouping across settings children | approved |
| Compact desktop quick-action group | candidate |
| iPhone keyboard/pinch behavior | **device-pending** |
