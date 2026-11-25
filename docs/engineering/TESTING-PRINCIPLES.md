# Testing Principles and Strategy

## Goals

- Provide confidence at each merge gate without slowing delivery
- Align effort to phase: scaffolding vs release-candidate vs hardened product
- Use a consistent, modern stack (Vitest, Playwright, Supertest)

---

## Test Types and When to Apply

| Test Type           | Tool                     | Phase Gate     | Scope                   | Goal                        |
| ------------------- | ------------------------ | -------------- | ----------------------- | --------------------------- |
| Manual verification | CLI/Postman              | Phase → `dev`  | Critical paths          | Basic smoke; no regressions |
| Unit tests          | Vitest                   | `dev` → `main` | Services, utils         | Business logic, edge cases  |
| Integration tests   | Vitest + Supertest       | `dev` → `main` | API boundaries          | HTTP contracts, error paths |
| E2e tests           | Playwright               | Phase 13/14    | UI flows                | User journeys, cross-app    |
| Security regression | Vitest + custom fixtures | Phase 13/14    | Tenant isolation, authz | No cross-tenant leaks       |
| Performance smoke   | Playwright/k6            | Phase 14       | Hot paths               | Latency/throughput bounds   |

---

## Phase 1 (Foundations) → `dev`

**No automated tests required.** Manual verification suffices:

- API boots
- `/health` returns 200
- `/tenancy/memberships` respects tenant context
- Catalog stubs return expected errors

**Rationale:** Phase 1 is scaffolding; exhaustive testing comes later.

---

## `dev` → `main` (Release Candidate)

**Required before first tagged release:**

- Unit tests for core services (CatalogService, PrismaService)
- Integration tests for all API endpoints
- Basic tenant isolation smoke (not exhaustive)

**Still not required:**

- Full security hardening (Phase 13)
- Performance/load (Phase 14)
- UI E2e (later phases)

---

## Phase 13/14 (Testing & Security)

**Exhaustive validation:**

- Playwright E2e for storefront/merchant/admin flows
- Security regression suites (cross-tenant, IDOR, deny-by-default)
- Performance smoke (search, checkout hot paths)
- CI gates and release readiness reports

---

## Tooling Details

### Unit Tests (Vitest)

- Fast, in-memory
- Mock external deps (Prisma, Redis)
- Focus on business logic, edge cases

### Integration Tests (Vitest + Supertest)

- Real HTTP server via NestJS TestModule
- Real database (test schema) or transactional fixtures
- Validate contracts, error envelopes

### E2e Tests (Playwright)

- Full browser automation
- Multi-app flows (storefront → admin)
- Visual and functional regression

### Security Regression

- Custom fixtures for tenant data
- Assert deny-by-default, no existence leaks
- Run in CI with isolated test schema

---

## File Organization

```
apps/api/src/**/*.spec.ts          # Unit tests
apps/api/test/**/*.integration.spec.ts  # Integration tests
apps/*/test-e2e/**/*.spec.ts       # Playwright E2e (when UI exists)
packages/db/test/**/*.rls.spec.ts  # RLS/security regression
```

---

## CI Gates

- **Phase → `dev`:** Manual verification checklist
- **`dev` → `main`:** Unit + integration tests pass
- **Phase 13/14:** Full suite + security + performance smoke

Failures are explicit and stop the pipeline.

---

## Standards

- Use Vitest globals (`describe`, `it`, `expect`) with `globals: true`
- Write tests for failure paths, not just happy paths
- Keep tests fast and deterministic; no flaky sleeps
- Use descriptive test names: “should reject when tenantId missing”

---

## Disposable Local Verification

The API suite truncates fixture tables and deletes Redis test keys. Never point it
at a development or production database containing data you want to keep. Run it
against dedicated disposable PostgreSQL 16 and Redis 7 instances instead. Ports
5544 and 6388 avoid the normal development services on 5433 and 6379.

On a **new, empty** local test database, apply the Prisma migrations as the
migration owner, then apply every numerically prefixed RLS file in lexical order:

```sh
export SEED_DATABASE_URL='postgresql://spareparts:spareparts@127.0.0.1:5544/test_spareparts'
DATABASE_URL="$SEED_DATABASE_URL" npm run migrate:deploy --workspace=@spareparts/db
DATABASE_URL="$SEED_DATABASE_URL" npx prisma migrate diff --config packages/db/prisma.config.ts --from-config-datasource --to-schema packages/db/prisma/schema.prisma --exit-code
for policy in packages/db/rls/[0-9]*.sql; do
  DATABASE_URL="$SEED_DATABASE_URL" npx prisma db execute --config packages/db/prisma.config.ts --file "$policy" || exit 1
done
```

The schema drift check runs **before** RLS setup, which also installs unmanaged
supervisory views and audit tables. The policy batch can be reapplied: policies
and triggers are replaced without disabling RLS. The legacy catalog section in
010 runs only for its legacy schema; 020–023 define the current catalog policies.

Provision a separate `test_spareparts` login with `NOSUPERUSER NOBYPASSRLS`, schema
usage, ordinary DML privileges on fixture tables, sequence usage, and membership
in `spareparts_app`. Do **not** grant it supervisory role membership, ownership,
DDL rights, `_prisma_migrations` access, or materialized-view access. Fixture
cleanup uses `SEED_DATABASE_URL`; application assertions use the restricted role.
The bootstrap security spec checks that the application role cannot bypass RLS.

```sh
export DATABASE_URL='postgresql://test_spareparts:test_spareparts@127.0.0.1:5544/test_spareparts'
export TEST_DATABASE_URL="$DATABASE_URL"
export REDIS_HOST=127.0.0.1 REDIS_PORT=6388 REDIS_TEST_DB=15
export REDIS_KEY_PREFIX='test:idempotency:'
npm ci
npm run generate --workspace=@spareparts/db
NX_NO_CLOUD=true NX_DAEMON=false npx nx run-many -t typecheck,test,build,lint --skip-nx-cache
npm run lint
npm run test:lint
```

These URLs contain disposable local fixture credentials only. API specs are
serialized because cleanup is global within the test database. Checkout specs
honor the same Redis host, port, and test database overrides as global setup.

For an existing database previously synchronized with `db push`, inspect and
back up its schema before deploying the restored checkout migration: tables may
already exist without migration records. Never reset it or mark migrations as
applied without first verifying that their SQL matches the existing schema.

### Prisma 7 connection boundaries

Prisma CLI commands use `packages/db/prisma.config.ts` and an explicitly exported
`DATABASE_URL`; they do not infer administration credentials. Client generation
works without a database URL or a live connection. Existing client imports stay
stable through the supported `prisma-client-js` generator during this migration.

Application, seed, and test clients use `createPrismaClient` from
`@spareparts/db/client` with an explicit PostgreSQL URL containing the database
user, host, and database name. The factory creates no global client and grants no
privileges. Existing transaction helpers still establish RLS context. Each owner
must disconnect its client. The legacy `runInTransaction` helper now requires its
caller-owned client as its first argument rather than creating a global pool.

The pg adapter defaults to ten connections, a five-second connection/acquisition
timeout, and a five-minute idle lifetime. URL settings `schema`, `connection_limit`,
`connect_timeout`, and `max_idle_connection_lifetime` are mapped explicitly. Pool
limits and timeout values must be positive integers; if supplied, `pool_timeout`
must equal `connect_timeout` because pg uses one timeout for both behaviors. Do
not assume other Rust-engine URL parameters carry over. TLS certificate checking
is not disabled; configure trusted certificates instead of bypassing validation.

The Prisma config's pinned Effect dependency receives a scoped, mature same-major
security patch. Verify both CLI operations and application tests after changing
that override; a Prisma major upgrade alone does not clear that advisory.

### Explicit development seeding

Provision a dedicated local database whose name contains a `dev`, `development`,
or `test` token (separated by underscores or hyphens). Deploy migrations and the
complete ordered RLS bootstrap before creating business fixtures. Never reset an
existing development database to prepare these fixtures.

Set `SEED_DATABASE_URL` privately to that database's privileged administration
connection. It must use localhost/loopback and the public schema; the runner does
not fall back to `DATABASE_URL`. Confirm the exact database name and identify the
operator explicitly:

```sh
NODE_ENV=development SEED_CONFIRM_DATABASE=spareparts_dev SEED_OPERATOR=local-developer \
  npm run db:seed --workspace=@spareparts/db
```

This inserts only missing product/cart/order lookup rows. These are development
lookup defaults, not approved production lifecycle policies. Existing labels and
behavior flags are never overwritten. Application logins without PostgreSQL
superuser/BYPASSRLS authority are rejected before writes; no privileges or RLS
policies are changed by the command.

For explicit demo data, also supply `SEED_CUSTOMER_PASSWORD` privately through the
local environment (at least 12 characters), then run:

```sh
NODE_ENV=development SEED_CONFIRM_DATABASE=spareparts_dev SEED_OPERATOR=local-developer \
  npm run db:seed:fixtures --workspace=@spareparts/db
```

Fixture mode adds two clearly named development merchants with classified,
published products, variants, opening inventory, and a customer at
`buyer@spareparts-development.test`. It uses the normal customer-registration
bootstrap and inventory audit trigger. Opening stock, classification, and
publication changes are attributed to the operator as development initialization,
not fabricated historical sales. It creates no carts, orders, payments, or sessions.
Repeat runs preserve stock changes and existing customer credentials; identifier
collisions fail rather than overwrite unrelated records.

Retain the structured `seed.started`, `seed.completed`, and `seed.failed` output
with the operator's run records. It excludes connection URLs, passwords, and raw
database errors. This is local development administration, not production
provisioning or a production audit-storage implementation. Seed boundary tests
run with `npm test --workspace=@spareparts/db` and the repository Nx test target.

---

## References

- `docs/implementation/tasks/phase-14-testing-verification/`
- `docs/engineering/JSDOC-STANDARD.md`
- Phase 14 tasks for security, performance, and release readiness
