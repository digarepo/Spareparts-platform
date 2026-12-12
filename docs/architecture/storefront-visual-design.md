# Storefront Visual Design System

This document records the approved LeMekina customer-storefront visual
foundation. It applies to `apps/storefront` only. Merchant dashboard, platform
admin, shared semantic colors, shared Badge variants, and the global Mira UI
DNA are separate ownership boundaries and are not governed by this document.

## Brand primitives

| Primitive     | HEX       | OKLCH                         | Use                                                                        |
| ------------- | --------- | ----------------------------- | -------------------------------------------------------------------------- |
| Midnight Navy | `#10243A` | `oklch(0.2558 0.0493 252.28)` | Primary light-theme action, primary foreground on amber, primary brand ink |
| Amber         | `#F59E0B` | `oklch(0.7686 0.1647 70.08)`  | Brand accent and primary dark-theme action                                 |
| Off-white     | `#F4F6F8` | `oklch(0.9722 0.0034 247.86)` | Standard light surface and light primary foreground                        |

The exact Amber value is a brand and filled-action color. It is not used as
small normal text on the light page because that combination does not meet
normal-text contrast. Small amber emphasis in light mode uses the derived
`--brand-accent-strong` token.

## Approved surfaces and foregrounds

| Token role         | Light                                     | Dark                                      |
| ------------------ | ----------------------------------------- | ----------------------------------------- |
| Recessed surface   | `#DFE5EB` / `oklch(0.9191 0.0104 247.94)` | `#0E1926` / `oklch(0.21 0.0305 253.27)`   |
| Page background    | `#EDF1F5` / `oklch(0.9563 0.0069 247.9)`  | `#142131` / `oklch(0.2441 0.0358 254.17)` |
| Standard card      | `#F4F6F8` / `oklch(0.9722 0.0034 247.86)` | `#1C2C3E` / `oklch(0.2878 0.0396 252.09)` |
| Elevated surface   | `#F8FAFC` / `oklch(0.9842 0.0034 247.86)` | `#25374A` / `oklch(0.3301 0.0412 250.47)` |
| Floating surface   | `#FAFBFC` / `oklch(0.9876 0.0017 247.84)` | `#304458` / `oklch(0.3786 0.0428 249.01)` |
| Foreground         | `#10243A` / `oklch(0.2558 0.0493 252.28)` | `#E8EDF3` / `oklch(0.944 0.0097 252.81)`  |
| Muted foreground   | `#526478` / `oklch(0.4961 0.0389 251.3)`  | `#A8B8C9` / `oklch(0.7757 0.0301 249.83)` |
| Border             | `#D0D8E1` / `oklch(0.8788 0.0151 251.17)` | `#35495E` / `oklch(0.3977 0.0437 250.18)` |
| Input border       | `#828F9D` / `oklch(0.6442 0.0258 250.2)`  | `#708297` / `oklch(0.5997 0.0384 252.43)` |
| Primary            | `#10243A` / `oklch(0.2558 0.0493 252.28)` | `#F59E0B` / `oklch(0.7686 0.1647 70.08)`  |
| Primary foreground | `#F4F6F8` / `oklch(0.9722 0.0034 247.86)` | `#10243A` / `oklch(0.2558 0.0493 252.28)` |
| Brand accent       | `#F59E0B` / `oklch(0.7686 0.1647 70.08)`  | `#F59E0B` / `oklch(0.7686 0.1647 70.08)`  |

Canonical implementation lives in `apps/storefront/app/app.css` using native
OKLCH custom properties and Tailwind CSS v4 token mappings.

## Derived interaction tokens

| Token                   | Light                         | Dark                          | Use                                   |
| ----------------------- | ----------------------------- | ----------------------------- | ------------------------------------- |
| `--primary-hover`       | `oklch(0.3105 0.0523 250.79)` | `oklch(0.7995 0.1543 74.7)`   | Primary hover                         |
| `--primary-active`      | `oklch(0.2178 0.0401 251.43)` | `oklch(0.6846 0.1529 64.57)`  | Primary pressed state                 |
| `--surface-hover`       | `oklch(0.946 0.0093 242.84)`  | `var(--surface-elevated)`     | Hover and subtle interactive surfaces |
| `--surface-selected`    | `var(--surface-recessed)`     | `var(--surface-floating)`     | Selected chips, rows and controls     |
| `--surface-active`      | `oklch(0.8968 0.014 247.98)`  | `oklch(0.4232 0.0451 250.09)` | Pressed neutral surfaces              |
| `--surface-disabled`    | `var(--surface-page)`         | `var(--surface-page)`         | Disabled backgrounds                  |
| `--control-surface`     | `var(--surface-standard)`     | `var(--surface-standard)`     | Border-led form control backgrounds   |
| `--disabled-foreground` | `oklch(0.6041 0.0294 251.81)` | `oklch(0.5688 0.0344 249.93)` | Disabled text and icons               |
| `--brand-accent-strong` | `oklch(0.4732 0.1247 46.2)`   | `var(--brand-accent)`         | Small brand-emphasis text only        |

The shadcn `--accent` remains a neutral interaction surface token. The Amber
`--brand-accent` is independent and must not be used to communicate warning,
success, destructive or information status.

## Surface hierarchy and elevation

Use tonal separation before shadows:

1. `--surface-recessed` for image wells, inactive inset areas and recesses.
2. `--surface-page` for the application canvas.
3. `--surface-standard` for ordinary cards and grouped content.
4. `--surface-elevated` for the sticky header, hero areas, footer and important
   raised sections. The sticky header uses this level rather than floating
   material so the approved input border retains at least 3:1 contrast against
   adjacent header material in both themes.
5. `--surface-floating` for popovers, dropdowns and other floating UI.

`--elevation-1` is a restrained card/section shadow. `--elevation-2` is for
elevated panels. `--elevation-3` is reserved for floating surfaces. Shadows use
navy-tinted chroma at low opacity plus subtle inset edge highlights. Do not
introduce pure black or pure white authored shadows, borders, overlays or
highlights. Official logo assets, photography and third-party media are exempt.

Catalog cards should remain dense, mostly flat and border-led. Do not apply
large decorative shadows, glass effects or routine gradients to product cards,
sections or page backgrounds.

## Typography and control sizing

Inter remains the storefront typeface. Hierarchy is established through size,
weight, line height, foreground contrast and spacing rather than oversized or
uniformly heavy headings. Prices, quantities and comparable numeric data use
`tabular-nums`.

Storefront controls use targeted sizing rather than changing the compact shared
Mira DNA:

- approximately 44px primary touch actions on small screens;
- approximately 40px primary actions on desktop;
- approximately 36px dense secondary/filter controls where appropriate;
- 1px borders and 1px visible focus rings.

## Logo and icon usage

Production storefront assets live under `apps/storefront/public`:

- `/brand/lemekina-mark-light.svg`: Navy L plus Amber M for light mode.
- `/brand/lemekina-mark-dark.svg`: White L plus Amber M for dark mode.
- `/favicon.svg` and `/favicon.ico`: Navy symbol on Amber.
- `/icons/favicon-*.png`, `/icons/apple-touch-icon.png`, `/icons/icon-192.png`,
  `/icons/icon-512.png`: browser, touch and install icons.
- `/site.webmanifest`: installation metadata.

The temporary wordmark is plain replaceable text. It is intentionally split as
`Le` in the theme foreground (Midnight Navy in light mode, approved off-white
in dark mode) and `Mekina` in brand Amber in both themes. It is implemented by
`apps/storefront/app/shell/brand-mark.tsx` and must remain easy to replace when
final wordmark typography is approved. Do not redraw or alter the symbol
geometry.

The complete source brand-kit archive is not bundled into the application or
committed as part of the storefront runtime. Only assets used by the app are
kept under `public`.

## Accessibility constraints

Verify contrast in the real UI rather than assuming OKLCH lightness is enough.
Current key measurements are:

- light foreground on card: 14.51:1;
- light muted foreground on card: 5.61:1;
- light input border on card: 3.05:1;
- light primary foreground on primary: 14.51:1;
- dark foreground on card: 12.06:1;
- dark muted foreground on card: 7.01:1;
- dark input border on card: 3.60:1;
- dark primary foreground on primary: 7.32:1.

Exact Amber (`#F59E0B`) must not be introduced as small normal text on light
surfaces; its relevant inverse relationship measured approximately 1.98:1.
The temporary split-color `LeMekina` wordmark is an explicit brand-name
logotype treatment rather than normal copy, so automated contrast tools report
it even though WCAG contrast requirements exempt logos and brand names. If the
final approved wordmark is instead treated as ordinary interface text, its
color or background must be adjusted. All other copy must use an accessible
foreground token.

Existing semantic colors are intentionally unchanged. The known dark
destructive foreground/card relationship of approximately 4.10:1 is deferred
technical debt because correcting it would require changing the shared semantic
system outside this storefront-only task.

Status communication must retain text or icon affordances rather than relying
on color alone. Reduced-motion behavior is centralized in the storefront CSS
and must be preserved.
