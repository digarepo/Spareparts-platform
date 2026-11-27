# Redis adoption scope and non-goals

Redis is an ephemeral coordination and replay-safety substrate. PostgreSQL remains the only
authoritative store for domain, financial, inventory, order, payment, and fulfillment truth.

## Permitted uses

- Idempotency markers and pointers to authoritative records.
- Short-lived distributed coordination locks that reduce duplicate concurrent processing.
- Rate-limit counters with explicit TTLs.
- Ephemeral reservation coordination where an authoritative Postgres record governs the outcome.
- Derived cache entries that can be discarded without changing domain truth.

## Prohibited uses

Redis must never store or become authority for:

- account, tenant, order, payment, escrow, fulfillment, inventory, or ledger state;
- balances, totals, allocations, reservations, shipment state, or payout decisions;
- secrets, access tokens, refresh tokens, payment credentials, or PII;
- an alternate execution path that bypasses Postgres constraints, transactions, or RLS.

Redis data is volatile evidence of coordination only. If Redis and Postgres disagree, Postgres wins.
If Redis is unavailable for a flow that requires coordination, that flow must fail closed or use its
authoritative Postgres fallback; it must not silently skip safety controls.

## Operational requirements

- Keys are built through the shared Redis key policy and include environment plus tenant identity
  when tenant-scoped.
- Ephemeral keys require explicit TTLs.
- Client-controlled key material must be bounded or hashed.
- Logs may contain key fingerprints, never complete replay keys.
