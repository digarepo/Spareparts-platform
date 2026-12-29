# Proposed reusable skills (provisional)

Skills distilled from the design program for codification once the operator
accepts the reference implementation. Each entry names the trigger
situation and the compressed rule set. Nothing here is authoritative until
reviewed.

## 1. mobile-shell-composition

Trigger: building or reviewing any narrow-viewport application surface.

- Task hierarchy beats feature inventory: performance truth, attention
  queue, quick actions, then activity.
- Floating bottom navigation, five items maximum, exactly one active with
  `aria-current="page"`; badge counts are decorative duplicates.
- The primary forward action lives in a pinned bottom bar, never buried in
  dialogs or hover menus.
- Single-column containers never use bare `grid` (implicit tracks expand
  to content); use `flex flex-col` or explicit `grid-cols-1` with `min-w-0`
  children. Verify zero horizontal overflow at 390px on every surface.
- The platform brand mark lives in navbars and footers; tenant identity is
  a separate element and never borrows the platform geometry.

## 2. honest-quantity-arithmetic

Trigger: any surface displaying inventory, money or composed totals.

- Quantities reconcile visibly: on hand equals available plus reserved
  plus allocated. If they do not reconcile, surface the divergence rather
  than hiding it.
- Totals decompose honestly. When a stored record contradicts its tax or
  component treatment, show the inconsistency note; never silently adjust
  or round away the contradiction.
- Zero is honest: an empty metric renders as zero with explanation, never
  as a broken chart or a fabricated sparkline.
- Money is decimal strings end to end. JavaScript `number` arithmetic on
  money is a defect; bigint plus string concatenation is a real corruption
  class (`BigInt(0) + "150000"` yields `"0150000"` without throwing).

## 3. transaction-safe-operations

Trigger: implementing any mutation a user can retry.

- Operation identity is a persistent ULID generated before first
  submission and reused across retries, so a retried operation is
  idempotent. `crypto.randomUUID()` is not a ULID and contract validation
  rejects it.
- Destructive or irreversible actions pass through governed confirmation
  showing scope, required permission and consequence.
- Server refusals must be actionable: state what the operator can do
  instead, with references support can use.

## 4. failure-closed-design

Trigger: designing error, empty, and degraded states.

- Fail closed with retry: unverified information is never shown as if
  verified. A failed query renders an honest failure state with Try again,
  not skeletons forever and not fabricated fallbacks.
- Identity never fabricates: a missing store or user name renders an
  explicit unavailable state, never a generic placeholder that looks real.
- Copy explains the task or consequence in operator language; internal
  identifiers appear as copyable support references, not anchors.

## 5. tax-aware-entry

Trigger: any price or tax-influenced numeric entry.

- Entry mode follows the configured policy: inclusive and exclusive entry
  are both first-class, with live decomposition adjacent to the amount.
- Mode switching preserves the intended customer-facing price through
  exact decimal conversion; never recompute by re-rounding the input.
- When the policy cannot be verified, refuse entry with retry rather than
  guessing treatment.
- Decompose with the exact vector set: inclusive 200.00 at 15 percent is
  173.91 plus 26.09; exclusive entry of 173.91 reproduces the same
  customer price drift-free.
