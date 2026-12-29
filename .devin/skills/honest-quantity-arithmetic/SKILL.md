---
name: honest-quantity-arithmetic
description: Render inventory quantities, money, and composed totals with honest, reconciling arithmetic. Use when any surface displays stock counts, prices, VAT, or derived totals in merchant or storefront code.
---

# Honest quantity arithmetic

- Quantities reconcile visibly: on hand equals available plus reserved
  plus allocated (authoritative formula from the inventory repository).
  If they do not reconcile, surface the divergence rather than hiding it.
- The available count is the dominant figure; supporting components
  (reserved, allocated, on hand) stay secondary. Proportional bars are
  allowed only when they decompose a true total; label every segment and
  keep the numeric legend (color alone is insufficient).
- Totals decompose honestly. When a stored record contradicts its tax or
  component treatment, show the inconsistency note; never silently adjust
  or round away the contradiction.
- Zero is honest: an empty metric renders as zero with explanation, never
  as a broken chart or a fabricated sparkline.
- Money is decimal strings end to end (`ETB 1,234,567.00`, ISO code plus
  space). JavaScript `number` arithmetic on money is a defect; bigint
  plus string concatenation is a real corruption class (`BigInt(0) +
  "150000"` yields `"0150000"` without throwing).
- Receipt vocabulary is fixed: Subtotal, VAT, Total, Delivery,
  Grand total, VAT inclusive, VAT exclusive.
