# Data Architecture and Authority

PostgreSQL is the single authoritative data store for the platform.

All tenant isolation is enforced at the database level using Row-Level Security
(RLS). Application-level authorization is considered defense in depth and must
never be relied upon as the primary enforcement mechanism.

Derived data systems (such as search indexes) are non-authoritative and must
never be treated as a source of truth.

## RLS context and aggregation operations

Prisma `count`, `groupBy`, and `aggregate` operations carry actor context
exactly like `findMany`. They were once exempt from RLS session-variable
installation in `shouldSetRlsContext`, which made every aggregation executed
outside an RLS transaction fail closed to zero rows under the restricted
production database role — corrupting pagination totals, dashboards, and
count-based invariants while remaining invisible locally (the development
role bypasses RLS). The exemption is removed; do not reintroduce it or
similar operation-class carve-outs.

Consequences for application code:

- List endpoints read page contents and totals inside a single
  `AuthContextManager.withRlsTransaction` so rows and totals come from one
  consistent snapshot and the context is installed once per request, not
  once per operation.
- Standalone aggregations (metrics, dashboards) may run non-transactionally;
  the extension wraps each in its own context-setting transaction. They are
  independent point-in-time values and do not require cross-aggregate
  snapshot consistency.
- Regression coverage lives in
  `apps/api/e2e/rls-aggregation-context.e2e.spec.ts` and runs against the
  restricted production-shaped role across multiple tenants and empty
  datasets.
