# Cache invalidation guidelines

Caches are derived read optimizations only. A cache miss, stale entry, corruption, or Redis outage
must never change a domain outcome.

## Rules

- Prefer cache-aside reads: check Redis, fall back to the authoritative Postgres read, then populate
  the cache best-effort.
- Cached values require explicit TTLs and typed serialization boundaries.
- Tenant-scoped cached values require tenant-scoped keys.
- Do not cache PII, secrets, payment-method details, or authoritative financial records.
- Mutations must not block on cache invalidation. If explicit invalidation fails, TTL expiry is the
  safe fallback.
- Platform aggregate keys must not allow tenant behavior or private values to be reverse-inferred.
- Any mismatch is resolved by discarding the cache entry and reading Postgres.

The MVP invalidation strategy is TTL-only unless a read model documents a narrower explicit
invalidation hook.
