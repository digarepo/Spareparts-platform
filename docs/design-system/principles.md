# LeMekina design principles

Canonical authority for all application design decisions. Ratified by
operator approval of the reference prototype direction.

## Operating principles (mandated)

1. Mobile-first design.
2. Native-like mobile interactions.
3. Task-oriented information architecture.
4. Progressive disclosure.
5. Minimal cognitive load.
6. Prominent primary actions.
7. Consistent application behavior.
8. Meaningful visual hierarchy.
9. Accessibility by default.
10. Predictable navigation.
11. Reliable error recovery.
12. Honest operational states.
13. Plain business language.
14. Ethiopian localization readiness.
15. Performance on affordable mobile devices and unreliable connections.
16. Architecture that supports expansion without repeated redesign.
17. Preservation of security, financial integrity, auditability and
    authorization boundaries.

The target user test: an Ethiopian spare-parts merchant who has never
used an enterprise system can run daily operations from a phone behind
a shop counter. No implementation terminology is ever required reading.

## Adopted standards and sources

| Standard | Adoption | Notes |
| --- | --- | --- |
| WCAG 2.2 AA | binding | target-size minimum 24px (we exceed at 44px), focus appearance, contrast, zoom never disabled |
| WAI-ARIA APG | binding | dialog, sheet, toast, navigation patterns per APG |
| Apple HIG (iOS) | adaptive | bottom-tab navigation model, large touch targets, safe-area respect, modal task focus; adapted to web constraints — no native-only behaviors assumed |
| Material Design 3 | reference | contextual action bar (bottom app bar pattern), elevation restraint; NOT adopted: FAB-only primary actions, android-specific chrome |
| GOV.UK Design System | binding for content | plain-language error messages that say what happened and what to do; one thing per page where tasks are consequential; hint text patterns |
| MDN viewport/interaction docs | binding technical reference | visualViewport behavior differences across browsers drive the keyboard engine |

Rejected alternatives and why:

- Native-only keyboard APIs as sole mechanism (VirtualKeyboard API is
  Chromium-only): rejected as a dependency; used only as progressive
  enhancement. visualViewport + dynamic viewport units are the portable
  base layer.
- Hiding the software keyboard programmatically or locking scroll:
  rejected — breaks accessibility and user control.
- `user-scalable=no` / maximum-scale caps: rejected unconditionally.
- Hardcoded keyboard heights: rejected — keyboard size varies by device,
  locale, orientation and prediction bar state.

## Design rules (from evidence and prior assessment, ratified)

1. Layout first, chrome second: if a region only holds together because
   of its card border, the layout is wrong.
2. One emphasized surface per view: the interactive task region.
3. Cards for browsing, rows for comparing. Comparison data never cards.
4. Answer the worry beside the button: every consequential action states
   its immediate consequence in one line nearby.
5. Cut what a user would click without: every visible field must pass
   the would-they-still-click test; the rest lives behind disclosure.
6. Real content robustness: 40-char names, missing images, 7-digit
   amounts, zero states are designed, not truncated-by-accident.
7. Every state is designed: loading, refreshing, empty, search-empty,
   loaded, overflow, error, degraded, permission, offline, processing,
   success-with-next.
8. Success includes the next step or explicit closure.
9. Frequent operations are never exclusively inside ellipsis menus.
10. Mobile layouts never carry desktop-only controls that provide no
    practical mobile value (column choosers, density toggles).
11. Full identifiers are never the primary means of recognizing a
    product, order or line; they live in copyable secondary details.
12. Destructive actions are visually separated and never adjacent to
    primary commit actions.
13. Honest operational states: never display success for an uncertain
    outcome; uncertain outcomes say so and offer reconciliation paths.
14. Internal terminology (tenant scope, server-computed, correlation ID,
    E.164, reserved-to-allocated) never appears on business surfaces.
    Technical references exist behind progressive disclosure for support.
