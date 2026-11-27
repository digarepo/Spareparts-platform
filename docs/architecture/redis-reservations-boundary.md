# Redis reservation integration boundary

Redis reservations are permitted only as short-lived coordination hints. They are not inventory
reservations and must never be customer-visible proof of availability.

## Rules

1. Inventory authority remains in Postgres inventory tables, constraints, transactions, and RLS.
2. A Redis hold may serialize or reduce contention around an authoritative operation, but the
   authoritative operation must create its own Postgres record before any business outcome is exposed.
3. Redis reservation keys must be tenant-scoped, TTL-bound, and explicitly owned.
4. If Redis is unavailable, reservation-required flows fail closed rather than treating absence of a
   Redis hold as availability.
5. Release and expiry are cleanup mechanisms only; they do not mutate inventory truth.
6. Checkout, fulfillment, and payment flows must continue to reconcile through Postgres records.

No current checkout or inventory flow uses Redis as inventory authority. The checkout idempotency
implementation stores only an order reference after commitment and re-reads the authoritative order
when replayed.
