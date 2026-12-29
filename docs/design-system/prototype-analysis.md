# Prototype analysis — LeMekina mobile reference 01

Source: operator-supplied `LeMekina.zip` (approved design direction).
This document extracts the authoritative interaction architecture so
implementation can adapt principles without copying code.

## Layout structure

- Fixed application shell, maximum width 560px centered on large viewports.
- Viewport height driven by `visualViewport` (`--vh`), not `100vh` alone —
  the shell tracks keyboard resizing rather than fighting it.
- Three-region column: header / scrollable main / footer.
- Footer is EITHER the bottom navigation OR a contextual action bar,
  never both. Page type decides:
  - top-level destinations (Home, Orders, Inventory, More): bottom nav
  - task/editing/review screens: action bar (total + primary action)
- Safe-area insets applied to header top and footer bottom.
- `overscroll-behavior: contain` on the scroll region; `scroll-padding`
  keeps focused inputs clear of edges.

## Bottom navigation model

Five destinations: Home, Orders, Sell, Inventory, More.

- Sell is visually elevated (gold center button, raised above the bar)
  but is NOT a root tab: tapping it pushes a workspace onto the
  navigation stack. It never executes anything itself.
- Active destination: bold label + heavier icon stroke.
- Icons are simple line geometry; labels always present (no icon-only nav).

## Navigation stack semantics

- In-app back arrow in the header on sub-pages; root destinations show
  the store identity instead.
- The stack preserves scroll position AND form drafts per entry —
  returning to a list restores position, returning to a form restores input.
- `go(root)` clears the stack for top-level tabs; task screens push.
- Deep-link and browser-history integration is an implementation
  requirement the prototype does not demonstrate (web-native back).

## Keyboard engine (the critical pattern)

- `visualViewport` resize/scroll events update `--vh` and `--top`; the
  shell follows the keyboard instead of being overlapped by it.
- When a text input is focused, a `typing` class hides the bottom
  navigation entirely — removing competition for vertical space.
- The contextual action bar REMAINS visible above the keyboard, so the
  primary action (with its live total) is reachable without dismissing
  the keyboard.
- Focused input is scrolled into view with `scrollIntoView({block:'nearest'})`.
- Pinch-zoomed sessions (`scale != 1`) skip all viewport manipulation —
  accessibility zoom is never fought.
- focusout re-evaluates after 80ms so input-to-input switches do not
  flicker the navigation.
- No hardcoded keyboard heights anywhere; everything derives from the
  live viewport.
- Small-viewport fallbacks: below 430px height the header compresses;
  below 355px width the layout tightens padding and label sizes.

## Workflow patterns

### Quantity workflows (sell / receive / count)

1. Product selector (preselected when arriving from a product).
2. Fact panel: on hand, available, unit price — honest current state.
3. Quantity input with `inputmode=numeric` and a live effect hint
   ("Available to sell · N"; count mode reminds to include reserved units).
4. Footer: live-computed total (sale only) + Review action — visible
   with keyboard open.
5. Review screen: product, kind, quantity, on-hand-after,
   available-after, total — the complete consequence before commitment.
6. Commit once → toast confirmation → return to stock details.
7. Validation: whole positive numbers, availability constraints, errors
   render in an `role=alert` region scrolled into view near the action.

### Order workflow (simplified reference only)

Confirm → prepare → handover with explicit payment checkbox gate.
Production state machine remains authoritative; the reference shows the
interaction shape: one contextual primary action per stage, plain-language
guidance panel per stage.

### Access-error pattern

Friendly headline ("We couldn't open your store") + retry action +
progressive-disclosure support details + copyable reference with
clipboard fallback to manual selection. No technical cause speculation.

### Copy style

Plain merchant language throughout: "Record sale", "Receive stock",
"Count stock", "Only N available. Reduce the quantity." No scope, actor,
provisioning or infrastructure terminology.

## Token palette (reference values)

Light: paper #f5f7fa, card white, ink #122942, dim #54677b,
line #dce3ea, soft #e9eff6, positive #087758, brand navy #132f4b,
gold #ffcc42.
Dark: paper #0a1727, card #132338, ink #edf4ff, dim #adbed2,
line #30465e, soft #203751, positive #63dbab, brand inverse #b8d9ff,
gold unchanged.

NOTE: the brand kit colors (navy #10243A, amber #F59E0B) are the color
authority; prototype values are close approximations that implementation
reconciles toward brand-kit values. The prototype gold #ffcc42 is a
brighter tint of amber used for the elevated Sell affordance.

## What is explicitly NOT adopted

- Simulated stock/order state machines and in-memory mutations.
- Hardcoded figures, decorative chart path, simplified handover.
- The temporary LM study mark (brand kit geometry is authoritative).
- The prototype's raw CSS/JS (vanilla, no framework) — principles are
  adapted into the React/shadcn/tailwind architecture.
