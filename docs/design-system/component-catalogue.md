# LeMekina component catalogue

Status: living document, updated as the design program lands. Each entry
records the component's contract, usage rules and accessibility behavior.
Components marked shared live in `packages/ui` and are app-independent;
app components live beside their feature and may encode domain rules.

## Shared (`@spareparts/ui`)

### BottomNavigation `bottom-navigation.tsx` — shared
Floating bottom navigation for narrow viewports. Exactly one item is active
and exposes `aria-current="page"`; the container is a labelled navigation
landmark. Items carry icon plus label, never icon alone. The center action
may be visually emphasized but follows the same semantics. Badge counts are
decorative duplicates of text content elsewhere and are `aria-hidden`.
Usage: five items maximum; do not use for destructive or irreversible
actions; pair with scroll memory in the shell.

### ContextActionBar `context-action-bar.tsx` — shared
Pinned bottom action region for the primary forward action on a page.
Keeps the action reachable above the keyboard and clear of the navigation.
One primary action per surface; secondary actions demoted.

### PlatformMark / PlatformBrand `platform-mark.tsx` — shared
The LeMekina monogram in authoritative brand-kit geometry. The navy L
inverts to white in dark mode; the amber M is constant. Rendered inline so
theme switching is instant and no cache behavior is involved. Never use for
the circular merchant identity, which is a separate tenant concern. Sizes
are lossless; 14 to 16px for footer citations, 28 to 40px for brand
positions. `title` provides an accessible name when the mark stands alone;
omit it beside the wordmark.

### MobileShell `mobile-shell.tsx` — shared
Narrow-viewport shell primitives: header, content containment, keyboard
aware viewport tracking. Single-column containers must never use bare
`grid` (implicit tracks expand to content); use `flex flex-col` or
`grid-cols-1` with `min-w-0` children.

## Merchant application (`apps/merchant-dashboard`)

### MerchantMobileShell `components/layout/merchant-mobile-shell.tsx`
The merchant narrow-viewport frame: compact header with back affordance,
notification bell with count, floating bottom navigation. The bell count is
a live region sibling; the tenancy indicator stays in the shell because it
is a deliberate security boundary cue, while per-page duplicates are
removed.

### DashboardMobileHome `components/dashboard/dashboard-mobile-home.tsx`
Task hierarchy composition: performance hero (revenue truth, honest zero
states), attention queue (counts linking to filtered lists), quick actions,
then recent activity. Refresh lives inside the hero, not as a full-width
page action. No visible "Dashboard" heading on mobile; the screen is the
answer.

### InventoryMobileCardList `components/inventory/inventory-mobile-card-list.tsx`
Compact rows with expansion. Collapsed: product name, `variant · sku`
secondary line, dominant available count, visible Sell, Receive, Count
actions, full-width Details disclosure. Expanded stock summary: dominant
"Available to sell" figure, trailing "on hand" total, proportional
composition bar (available / reserved / allocated summing to on hand,
per the authoritative repository formula) with a labeled dot legend,
then count history and recent movements. Untracked variants share the
same row identity and SKU presentation inside a divided `rounded-xl`
list. Quantity arithmetic must always reconcile visibly; hidden
divergence is how operators lose trust.

### MerchantFilterBar `components/filter-bar/merchant-filter-bar.tsx`
The single URL-backed list-filter surface (`q`, select keys, date-range
`<key>_from`/`<key>_to`). Mobile renders `leading` controls on their own
row, then one compact row: icon search plus a `Filters` button with an
active-count badge opening a bottom `Sheet` (Reset / Done); an inline
`X` reset appears when filters are active. Desktop renders the labelled
control grid plus ghost Reset. All controls are `h-11` mobile /
`sm:h-7` desktop; selects keep `aria-label` since `<label htmlFor>`
cannot associate with a button trigger.

### MerchantSection `components/page/merchant-section.tsx`
Accessible page section: `title + actions` share one header row at every
breakpoint (`items-start justify-between`), description sits under the
title. Section-level actions never stack alone beneath the heading.

### MerchantLogoSection `components/page/merchant-logo-section.tsx`
Store identity composition: circular logo (or initials fallback), store
name, description and Edit grouped in one card; Upload/Replace and
Remove are contextual controls beneath the identity block. Removal is a
ghost-destructive subordinate action protected by the governed reason
dialog; upload and removal share the reason-required confirmation path.

### MobileNotificationBell `components/layout/mobile-notification-bell.tsx`
`size-10` circular bell, `lg:hidden`; unread badge is `bg-notification`
with `tabular-nums` capped at 99+. On dark hero surfaces callers pass
`border-transparent bg-white/15` plus a near-white foreground through
`cn()` — the merge is required because plain concatenation lets `bg-card`
win depending on stylesheet order.

### Physical inventory workflows `components/inventory/physical-inventory-workflows.tsx`
Guided Receive and Count workspaces as dedicated routes, not dialogs:
select product, enter quantity against visible current stock, confirm with
a governed review step, land on an honest completion state with next
actions. Operation identity uses the persistent ULID pattern
(`lib/operation-identity.ts`) so retries are transaction-safe.

### VariantSelection `components/inventory/variant-selection.tsx`
Product-first variant picking. Merchants think in products, not SKUs;
identifiers remain available through copyable references, never as primary
visual anchors.

### VatPriceEntry `components/catalog/vat-price-entry.tsx`
Segmented price entry adjacent to the amount: Includes VAT and Before VAT
modes, defaulting from the tenant pricing policy. Live decomposition shows
before-VAT, VAT and customer price. Switching modes preserves the intended
selling price through exact decimal conversion (`packages/ui/lib/vat-price.ts`,
round-trip verified drift-free over repeated switches). When the policy
cannot be loaded the component refuses entry with retry rather than
guessing tax treatment. Accessibility: labelled input, `role="group"` with
label on the segments, `aria-pressed` state, decomposition linked through
`aria-describedby`, errors announced with `role="alert"`.

### Order and fulfillment mobile compositions `components/orders/`, `components/fulfillment/`
Product-first identification throughout. Human order reference prominent,
internal ULIDs available as copyable support references. Financial summary
decomposes VAT honestly: consistent records show merchandise, included VAT
and delivery; records whose stored totals contradict their tax treatment
carry an explicit inconsistency note instead of a silently adjusted figure.
Terminal orders without fulfillment evidence surface an incoherence notice
rather than pretending the state is clean. The primary lifecycle action
lives in a bottom action bar; cancellation is a governed destructive action
with server-side refusal guidance when fulfillment has progressed.

## Storefront (`apps/storefront`)

### BrandMark `shell/brand-mark.tsx`
Theme-paired authoritative duotone assets for the public navbar.

### ProductCard `features/catalog/components/product-card.tsx`
Image surfaces degrade to the recessed placeholder with package icon when
media fails to load (`onError` state), never the browser broken-image
artifact. Price is always customer-facing truth under the active tax
treatment.

## Cross-cutting contracts

- Touch targets: minimum 44px (`min-h-11`) primary actions, 36px (`min-h-9`)
  compact inline retries.
- Focus rings and borders stay at 1px and visible to keyboard users.
- Internal identifiers render through `CopyableId` with copy feedback.
- Monetary values use ISO code plus space (`ETB 1,234.00`) from decimal
  strings; never JavaScript number arithmetic on money.
- Timestamps: relative under a day with exact time in the tooltip, full
  timezone-aware rendering afterward.
- No em or en dashes in user-facing copy.
