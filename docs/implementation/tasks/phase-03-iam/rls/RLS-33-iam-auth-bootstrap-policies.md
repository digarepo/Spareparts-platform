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

* **No table-level SELECT** on `Account` / `Session` (no IAM enumeration).
* **Reads and revocations only through narrow `SECURITY DEFINER` functions**
  in the `app` schema:
  * `app.lookup_auth_account(identity, scope, tenant)` — account resolution for login.
  * `app.get_auth_session(tokenFamily)` — session resolution for refresh.
  * `app.has_active_successor_session(identity, account, createdAt)` — distinguishes a
    refresh-rotation race (successor exists → 30s grace retry allowed) from explicit
    revocation such as logout (no successor → deny).
  * `app.revoke_auth_sessions(identity, account, exceptSession)` — rotation revocation.
  * `app.revoke_sessions_by_identity(identity)` — logout revocation.
  * `app.bootstrap_register_customer(...)` — atomic Identity + customer Account +
    PasswordCredential insert.
  * `app.insert_auth_session(...)` — session issuance that refuses a scope/tenant
    which does not exactly match the parent account.
* **Direct anonymous INSERT** on `Account`/`Session` only via narrow `WITH CHECK`
  policies (customer scope, no tenant; session must match its account) — retained
  as defense-in-depth.

### Why a dedicated `spareparts_bootstrap` role

IAM tables run under `FORCE ROW LEVEL SECURITY`, so even the table owner —
and therefore any `SECURITY DEFINER` function it owns — is subject to RLS.
The bootstrap functions are therefore owned by a dedicated `NOLOGIN` role,
`spareparts_bootstrap`, and the permissive policies are keyed on
`current_user = 'spareparts_bootstrap'`:

* `current_user` only takes that value while executing a definer function
  owned by the role — the condition is unreachable for a connected client.
* No role membership is ever granted, so `SET ROLE` escalation is impossible.
* `GRANT USAGE` on `public`/`app` plus table privileges are required for the
  role; RLS policies (not the grants) bound what the functions may touch.

This also resolves the Prisma `INSERT ... RETURNING` constraint: `RETURNING`
evaluates SELECT policies on the inserted row, which anonymous lacks — so all
bootstrap writes go through functions owned by the bootstrap role.

## Implementation Notes

* The API's fail-closed Prisma extension whitelists only the operations the
  boundary needs under a pre-auth context: `Identity.findUnique/findFirst`
  (scope-agnostic lookup, no RLS by design — see RLS-30), `AuthEvent.create`
  (audit), and raw `$queryRaw`/`$executeRaw` for the `app.*` functions.
* The pre-auth context is created only inside `AuthService` — never from
  request data or headers — and carries no identity fields.
* Self-registration is customer-scope only; platform/tenant accounts are
  provisioned by privileged flows.

## Acceptance Criteria

* Unauthenticated register/login/refresh/logout succeed through the real
  HTTP path under a non-superuser, non-BYPASSRLS application role.
* Anonymous callers cannot SELECT `Account`/`Session` rows directly.
* Refresh replay is denied after logout; rotation-race retries are allowed
  only within the grace window when a successor session exists.
* All other models remain fail-closed without an authenticated context.

## Dependencies

* RLS-30 — enable RLS on IAM tables
* RLS-31 — IAM tenant isolation policies
* `000-context.sql` — canonical `app.actor_kind` / `app.tenant_id` session vars
