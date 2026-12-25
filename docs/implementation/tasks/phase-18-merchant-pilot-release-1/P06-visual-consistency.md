# P06: Mobile and visual consistency

Status: implemented locally on `lemekina/p06-visual-consistency` (stacked on P05). Browser-verified on Chromium and WebKit. Nothing staged or deployed.

## Implemented scope

- **Transparent duotone favicon**: the boxed amber-background favicon is replaced with the canonical transparent navy/amber duotone brand mark from the brand kit, preserving the exact logo geometry. SVG plus regenerated raster fallbacks (16/32/48/64/192/512 PNG and multi-size ICO assembled as PNG-in-ICO). Apple touch icon and PWA icons deliberately keep solid amber-on-navy backing because maskable and touch icons require full-bleed backgrounds.
- **Brand palette alignment**: the merchant dashboard's placeholder teal (hue 185) is replaced with the approved LeMekina brand primitives — Midnight Navy primary in light mode, inverse navy surface hierarchy with Amber primary in dark mode — using the exact OKLCH values of the approved brand palette, including input borders that hold at least 3:1 contrast in both themes.
- **Merchant brand slot**: the sidebar brand shows the merchant's initials in a logo-shaped primary slot. Tenants have no logo concept in the data model today, so the initials fallback is the current reality for every merchant; the slot is shaped so a future media asset can replace it without restructuring the header.
- **320px header overflow correction** (found by the evidence matrix, not by inspection): five 44px touch targets plus the scope badge plus the redundant brand link could not fit at 320px, overflowing 14px. The redundant mobile brand link is now hidden below `sm` — the sidebar trigger carries navigation and brand identity, and the permanent scope disclosure is untouched. Touch target sizes are unchanged.

## Evidence matrix

| Requirement                                         | Evidence                                                                                                                                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transparent navy/yellow favicon, geometry preserved | `visual-consistency.spec.ts` asset test: both brand colors present, no opaque backing rect, raster fallbacks non-empty; small-size renders at 16px and 32px visually verified legible                             |
| Light inverse navy with yellow for dark mode        | computed-token assertions, not screenshots alone: `--primary` is exactly the navy OKLCH in light and exactly the amber OKLCH in dark; backgrounds are the approved navy-hue hierarchy with zero residual teal hue |
| Phone widths 320/375/390/430/768/1024/1440          | 7 width tests x 2 engines: zero horizontal overflow on the orders surface at every width after the header correction                                                                                              |
| Chromium and WebKit                                 | 24/24 passed across both engines (12 tests each)                                                                                                                                                                  |
| Complete stock-to-order workflow on a phone         | inventory, orders, and order-detail surfaces reachable and overflow-free at 390px with screenshot artifacts                                                                                                       |
| Merchant logo with initials fallback                | initials slot test verifies 1 to 2 uppercase initials render; logo upload capability documented as deferred because no tenant logo concept exists in the data model                                               |

## Audit of remaining blueprint items

- **Phone navigation, stock entry, order actions, dialogs, pagination, labels**: these surfaces carry no em/en dash violations, use the shared shadcn dialog and governance-action primitives, and pass the overflow matrix. The merged dev UX-correction work already addressed the structural issues; no additional divergence was found during the evidence pass. Deep route restructuring is explicitly out of scope and would conflict with in-flight parallel work.
- **One primary responsibility per route**: the large operational routes (inventory 722 lines, order detail 1098 lines) already organize around one responsibility with contextual dialogs. No restructuring undertaken.

## Deliberate deferrals

- **Tenant logo upload**: requires a media pipeline decision (storage, moderation, sizing) that no merchant can use today because the concept does not exist. The brand slot is logo-shaped so the capability can arrive without restructuring.
- **P05 opt-in settings toggle**: the settings-surface checkbox for shadow confirmation measurement remains deferred from P05; the API surface is complete and operator-configurable.

## Verification

- Merchant dashboard unit suite: 213/213 after all changes
- Browser evidence: 24/24 across Chromium and WebKit on the dedicated dev instances
