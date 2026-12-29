---
name: failure-closed-design
description: Design error, empty, loading and degraded states that never present unverified data as verified. Use when building or reviewing query states, empty lists, error cards, or degraded-data banners.
---

# Failure-closed design

- Fail closed with retry: unverified information is never shown as if
  verified. A failed query renders an honest failure state with
  `Try again`, not skeletons forever and not fabricated fallbacks.
- Identity never fabricates: a missing store or user name renders an
  explicit unavailable state, never a generic placeholder that looks
  real.
- Unknown counts are visually distinct from zero; an honest zero state
  explains itself ("No completed sales in the last 7 days").
- Empty states distinguish "nothing yet" from "nothing matches this
  search".
- Copy explains the task or consequence in operator language; internal
  identifiers appear as copyable support references (`CopyableId`), not
  anchors.
- State containers are shared: loading = `animate-pulse` muted cards;
  error = `rounded-xl border bg-card p-6 text-center`; empty = dashed or
  plain centered card with an icon.
