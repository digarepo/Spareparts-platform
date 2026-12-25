# Database access architecture audit and Drizzle evaluation

Status: assessment document for Release 1. No action is taken on these findings without explicit direction; the current architecture is production-sound and the release does not depend on any change recommended here.

## Current architecture (measured, not impressionistic)

The data layer is Prisma 7.10.1 over PostgreSQL with a defense-in-depth posture that is genuinely rare and genuinely valuable:

- **Row-level security is the real boundary.** The application connects as a restricted role that physically cannot reach rows outside the actor's scope; 65 ordered RLS policy files (RLS-101 through RLS-103 added in this release) plus table-level grants enforce tenancy, recipient ownership, and system-only surfaces at the database itself. A SQL injection in application code cannot escape tenant isolation because the database session variables bind the actor.
- **Actor context propagation** is a 1065-line Prisma extension (`auth-context.extension.ts`) using AsyncLocalStorage: every query inside the canonical `withRlsTransaction` boundary carries `SET LOCAL` session variables on the same connection, with a model/operation matrix (fail-closed by default, explicit exemptions documented with reasons), decision caching, and internal-system bypass requiring explicit typed context with audit logging.
- **Measured surface**: 89 files use the Prisma client, 34 services use the canonical RLS transaction boundary, only 5 files use raw SQL (catalog search projections, order event delivery, confirmation shadow evaluation, and the extension internals) — each because the operation is genuinely relational-set work (SKIP LOCKED claiming, recursive recipient resolution, advisory locking) that no ORM expresses.

## What is strong

1. The security posture is enforced beneath the application layer. ORM choice cannot weaken it because the database is the enforcer — this is the correct order of defenses.
2. Fail-closed defaults with documented exemptions. The audit trail of WHY each exemption exists lives in the code next to the decision.
3. Test infrastructure exercises the real restricted role with RLS active — the e2e suites in this release (10/10 merchant notifications, 5/5 confirmation preferences) prove the boundary rather than mocking it.

## Pain points (honest)

1. **The extension is the highest-complexity module in the codebase.** 1065 lines of interception logic, connection pinning, and cache semantics is a steep onboarding surface. New contributors must understand it before writing any data access, and its failure modes (context loss across microtask boundaries, edge cases in raw statement marking) are subtle. Mitigated today by strong test coverage and the canonical-boundary conventions documented in AGENTS.md.
2. **Raw query seams carry manual actor-context discipline.** The worker paths correctly use `withRlsTransaction` plus explicit internal context, but the discipline is by-convention; nothing structural prevents a future raw query outside the boundary beyond review and the fail-closed database posture (which does catch it — the query simply returns nothing or errors, but the failure is indirect).
3. **TypeScript type coverage ends at the raw boundary.** Raw SQL results are manually typed; schema drift is caught by integration tests rather than the compiler. This is the standard ORM escape-hatch cost and is currently small (5 files).
4. **Prisma client generation coupling.** Schema changes require client regeneration before typecheck; the migration-first workflow is disciplined but slower than pure-SQL migration tooling.

## Unnecessary abstractions — assessment

None found that merit removal. The extension looks like accidental complexity but is actually essential complexity: propagating actor identity into per-transaction database session state across an async runtime genuinely requires connection-pinned interception. Simpler alternatives (application-level where-clauses) would demolish the defense-in-depth posture that makes this system trustworthy. The correct simplification direction is documentation and onboarding, not removal.

## Drizzle evaluation

### The question

Whether Drizzle ORM should replace or complement Prisma in a future phase.

### What Drizzle would genuinely improve

1. **Raw seam type safety.** Drizzle's SQL-first query builder composes typed relational algebra; the five raw-SQL files could express SKIP LOCKED, recursive CTEs, and advisory locks with compile-time result typing instead of manual types. This is the strongest argument.
2. **Migration workflow.** Drizzle's migration generation is SQL-centric and lighter; schema diffing does not require the client-generation step.
3. **Query transparency.** Drizzle queries are visibly SQL-shaped, which matches this team's demonstrated need for exact relational semantics (SKIP LOCKED claiming, partial indexes, advisory locks).

### What Drizzle would not improve or would cost

1. **The extension must be rewritten either way.** The actor-context interception integrates with Prisma client internals (`$extends` query hooks). Drizzle has no equivalent interception point with the same maturity; the RLS propagation mechanism would need redesign around Drizzle's session/transaction API. This is the dominant cost — the 1065-line module and its test suite would be reimplemented against a moving target, and any correctness regression is a security regression.
2. **The RLS boundary does not care.** The security posture is database-enforced and ORM-independent; swapping ORMs buys zero security improvement.
3. **Ecosystem asymmetry.** Prisma's NestJS integration patterns, error taxonomy, and connection management are proven in this codebase under multi-instance worker load with lease fencing. Drizzle's postgres-js driver support is solid but the exact behaviors this system depends on (transaction-scoped SET LOCAL visibility, connection pinning guarantees under pool pressure) would need fresh verification, not assumption.

### Decision criteria (whenever this is revisited)

Adopt Drizzle only if all are true:

1. The actor-context propagation mechanism is reimplemented with equal or stronger guarantees, verified by the full RLS e2e suite (restricted role, fail-closed evidence) passing unchanged against the new integration.
2. The five raw-SQL files migrate with compile-time verification replacing manual types, demonstrated by deleting the manual type annotations.
3. Multi-instance worker semantics (SKIP LOCKED, lease fencing, connection pinning under pool saturation) are proven by the existing concurrency test matrix without modification of the tests' intent.
4. The migration chain replays identically — the 73-migration fresh-database replay is ORM-independent already and must stay that way.

Until then: **do not migrate**. The honest evaluation is that Drizzle's advantages are real but marginal against this codebase's center of gravity, because the hard part (RLS context propagation) is ORM-independent essential complexity that a swap reimplements rather than eliminates. If raw-SQL surface area grows significantly (the most plausible trigger), a Drizzle adoption spike scoped to the worker seam — not a wholesale migration — is the proportionate first experiment.

## Performance notes

No N+1 patterns were observed in the release-critical paths reviewed; list endpoints read inside single RLS transactions, and the worker fanout batches deliberately. The per-transaction `SET LOCAL` overhead is a handful of cheap planner-stable statements per transaction, measured inside the end-to-end latency evidence (median 1044ms commit-to-inbox including polling — comfortably inside pilot goals). No query-level optimization is warranted before pilot evidence identifies real hotspots.
