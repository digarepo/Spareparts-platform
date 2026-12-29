---
name: transaction-safe-operations
description: Implement user-retriable mutations safely — idempotency keys, governed confirmations, actionable server refusals. Use when adding or changing any mutation, sale, stock change, or governed action a merchant can retry.
---

# Transaction-safe operations

- Operation identity is a persistent ULID generated before first
  submission and reused across retries, so a retried operation is
  idempotent. `crypto.randomUUID()` is not a ULID and contract
  validation rejects it.
- Destructive or irreversible actions pass through governed confirmation
  showing scope, required permission and consequence.
- Governed mutations require a reason (≥10 characters, disclosed as
  saved in the audit trail).
- Destructive affordances are visually subordinate: ghost-destructive
  styling, confirmation-protected, never the largest action on the page.
- Server refusals must be actionable: state what the operator can do
  instead, with references support can use.
- Unsaved-changes protection: cancel arms a discard confirmation before
  leaving a dirty form.
- Pending actions stay disabled with visible progress; primary action is
  `flex-[2]` filled beside a `flex-1` outline cancel.
