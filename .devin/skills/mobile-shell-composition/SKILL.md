---
name: mobile-shell-composition
description: Compose or review narrow-viewport application surfaces using the LeMekina mobile shell rules. Use when building or changing any mobile page, list, header, bottom navigation, or action bar in the merchant or storefront apps.
---

# Mobile shell composition

- Task hierarchy beats feature inventory: performance truth, attention
  queue, quick actions, then activity.
- Floating bottom navigation, five items maximum, exactly one active with
  `aria-current="page"`; badge counts are decorative duplicates and stay
  `aria-hidden`.
- The primary forward action lives in a pinned bottom bar
  (`ContextActionBar`), never buried in dialogs or hover menus.
- Single-column containers never use bare `grid` (implicit tracks expand
  to content); use `flex flex-col` or explicit `grid-cols-1` with
  `min-w-0` children. Verify zero horizontal overflow at 390px and 320px
  on every surface.
- The platform brand mark lives in navbars and footers; tenant identity
  is a separate element and never borrows the platform geometry.
- The shell owns `env(safe-area-inset-*)` padding; pages and children
  never re-apply it.
- Results first: on list surfaces the first result must be reachable
  without scrolling past stacked filter chrome. Secondary filters go in
  a bottom sheet; keep a compact search row plus a Filters button with
  an active-count badge.
- Section headers keep `title + actions` on one row at every breakpoint;
  never stack a lone edit button under a heading.
- Controls on dark hero surfaces use `bg-white/15` translucent fills with
  near-white text, merged via `cn()` so base classes cannot win.
- Touch targets are 40px floor, 44px standard; focus rings and borders
  are ≤1px and stay visible.
