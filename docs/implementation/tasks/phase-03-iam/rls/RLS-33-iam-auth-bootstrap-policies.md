# Task: RLS-33 — IAM authentication-bootstrap policies (pre-auth boundary)

Blueprints: Domain B (Data & Environment Enforcement), Domain C (Identity & Scope), Domain E (Authentication & Trust Boundaries)
Phase: 03 IAM

## Layer

rls

## Package / Area

packages/db/rls — `033-iam-auth-bootstrap-policies.sql`

## Purpose

Provide the minimal, non-escalatable database surface required by the
unauthenticated → authenticated boundary (register / login / refresh /
logout) without giving anonymous callers any general IAM data access.

## Design

The boundary is implemented as a **pre-auth context** in the API
(`AuthContextManager.withPreAuthContext`), which maps to
`app.actor_kind = 'anonymous'` at the database layer. Anonymous actors get:

- **No table-level SELECT** on `Account` / `Session` (no IAM enumeration).
- **Reads and revocations only through narrow `SECURITY DEFINER` functions**
  in the `app` schema. Every function self-validates: it refuses to run
  unless `app.current_actor_kind() = 'anonymous'`, so EXECUTE privilege
  alone is not authority.
  - `app.lookup_auth_account(identity, scope, tenant)` — account resolution
    for login; bounded to one row, requires knowing the identity ULID.
  - `app.get_auth_session(tokenFamily)` — session resolution for refresh;
    keyed on the unguessable token family.
  - `app.has_active_successor_session(identity, account, createdAt)` —
    distinguishes a refresh-rotation race (successor exists → 30s grace
    retry allowed) from explicit revocation such as logout (no successor →
    deny).
  - `app.revoke_auth_sessions(successorSessionId)` — rotation revocation.
    The victim set (identity+account) is derived from the successor session
    row itself — callers cannot name an arbitrary victim.
  - `app.revoke_sessions_by_token_family(tokenFamily)` — logout revocation.
    Possession of the signed token's family is the authorization proof;
    callers cannot name an arbitrary identity.
  - `app.bootstrap_register_customer(identityId, email, passwordHash,
accountId)` — atomic Identity + customer Account + PasswordCredential
    insert. Scope is hardcoded `customer` with `tenantId NULL`; non-customer
    self-registration is impossible at the DB layer.
  - `app.insert_auth_session(id, identity, account, scope, tenant,
tokenFamily, expiresAt)` — session issuance that refuses a scope/tenant
    which does not exactly match an _active_ parent account, and an identity
    that does not own the account.
- **EXECUTE on bootstrap functions is granted only to the `spareparts_app`
  group role** (the application login role holds membership); `PUBLIC`
  execute is revoked. Helper functions used inside policies
  (`app.current_actor_kind`, `app.current_tenant_id`, …) keep `PUBLIC`
  execute because every connection needs them for policy evaluation.
- **Direct anonymous INSERT** on `Account`/`Session` only via narrow
  `WITH CHECK` policies (customer scope, no tenant; session must match its
  account) — retained as defense-in-depth.

### Why a dedicated `spareparts_bootstrap` role

IAM tables run under `FORCE ROW LEVEL SECURITY`, so even the table owner —
and therefore any `SECURITY DEFINER` function it owns — is subject to RLS.
The bootstrap functions are therefore owned by a dedicated `NOLOGIN` role,
`spareparts_bootstrap`, and the permissive policies are keyed on
`current_user = 'spareparts_bootstrap'`:

- `current_user` only takes that value while executing a definer function
  owned by the role — the condition is unreachable for a connected client.
- No role membership is ever granted, so `SET ROLE` escalation is impossible.
- `GRANT USAGE` on `public`/`app` plus table privileges are required for the
  role; RLS policies (not the grants) bound what the functions may touch.

This also resolves the Prisma `INSERT ... RETURNING` constraint: `RETURNING`
evaluates SELECT policies on the inserted row, which anonymous lacks — so all
bootstrap writes go through functions owned by the bootstrap role.

## Implementation Notes

- The API's fail-closed Prisma extension whitelists only the operations the
  boundary needs under a pre-auth context: `Identity.findUnique/findFirst`
  (scope-agnostic lookup, no RLS by design — see RLS-30), `AuthEvent.create`
  (audit), and raw `$queryRaw`/`$executeRaw` — and raw operations are further
  restricted to statements that exclusively invoke whitelisted `app.*`
  bootstrap functions (no quoted identifiers, no stacked statements, no
  direct table access). The extension's own `set_config` plumbing is marked
  internal and bypasses the whitelist.
- The pre-auth context is created only inside `AuthService` — never from
  request data or headers — and carries no identity fields. Client-supplied
  actor headers (`x-actor-kind`, `x-scope`, `x-tenant-id`, `x-user-id`) are
  ignored entirely; `RequestContextMiddleware` builds an anonymous actor
  and `AuthContextInterceptor` upgrades it from the JWT-verified
  `request.auth` on guarded routes.
- Self-registration is customer-scope only; platform/tenant accounts are
  provisioned by privileged flows.

## Production DB role model

| Role                     | LOGIN | SUPERUSER | BYPASSRLS | CREATEROLE | Owns protected tables           | Purpose                                                                                                                       |
| ------------------------ | ----- | --------- | --------- | ---------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `spareparts_migrate`     | yes   | no        | no        | yes\*      | yes (owns schema/tables)        | Migration & RLS applier — applies DDL, policies, functions; creates `spareparts_bootstrap`/`spareparts_app` at bootstrap time |
| `spareparts_app` (group) | no    | no        | no        | no         | no                              | Group role holding EXECUTE on `app.*` bootstrap functions + table grants; granted TO the app login role                       |
| `spareparts_runtime`     | yes   | no        | no        | no         | no                              | Application login role — member of `spareparts_app`; all HTTP traffic runs as this role under enforced RLS                    |
| `spareparts_bootstrap`   | no    | no        | no        | no         | owns only the `app.*` functions | `SECURITY DEFINER` function owner for the pre-auth boundary                                                                   |

- `SET ROLE spareparts_bootstrap` is impossible for every login role — no
  membership is ever granted, so `current_user` can only become
  `spareparts_bootstrap` inside its own definer functions.
- `spareparts_runtime` owns no protected tables and cannot impersonate the
  function owner; `CREATEROLE` on the migrate role exists only so the
  one-time role/function bootstrap can run — it may be revoked after setup.
- The dev-only `spareparts` role (SUPERUSER + BYPASSRLS) is a local
  convenience and must never be used as the application role in production —
  it masks all RLS enforcement. Tests must run as `test_spareparts`
  (non-superuser, non-bypass, member of `spareparts_app`).

## Acceptance Criteria

- Unauthenticated register/login/refresh/logout succeed through the real
  HTTP path under a non-superuser, non-BYPASSRLS application role.
- Anonymous callers cannot SELECT `Account`/`Session` rows directly.
- Refresh replay is denied after logout; rotation-race retries are allowed
  only within the grace window when a successor session exists.
- All other models remain fail-closed without an authenticated context.

## Dependencies

- RLS-30 — enable RLS on IAM tables
- RLS-31 — IAM tenant isolation policies
- `000-context.sql` — canonical `app.actor_kind` / `app.tenant_id` session vars
