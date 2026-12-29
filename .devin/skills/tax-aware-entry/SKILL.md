---
name: tax-aware-entry
description: Build price and tax-influenced numeric entry that preserves the operator's intent across VAT modes. Use for any price input, VAT decomposition display, or tax-mode switch in merchant or storefront code.
---

# Tax-aware entry

- Entry mode follows the configured policy: inclusive and exclusive
  entry are both first-class, with live decomposition adjacent to the
  amount.
- Mode switching preserves the intended customer-facing price through
  exact decimal conversion; never recompute by re-rounding the input.
- Literal input preservation: what the operator typed is what stays in
  the field; formatting never rewrites their digits mid-entry.
- Price inputs use `text-base` (16px) on mobile so iOS does not zoom on
  focus.
- When the policy cannot be verified, refuse entry with retry rather
  than guessing treatment.
- Decompose with the exact vector set: inclusive 200.00 at 15 percent is
  173.91 plus 26.09; exclusive entry of 173.91 reproduces the same
  customer price drift-free.
