# Session, cookie, and CSRF posture (SEC13-003)

Authoritative implementation: `apps/api/src/auth/customer-session-cookies.ts`,
`apps/api/src/auth/guards/csrf.guard.ts`. This document records the enforced
policy; it does not redefine it.

## Cookie inventory

Three cookies carry the customer browser session. Merchant and platform
dashboards use the bearer transport (Authorization header) and set **no**
session cookies.

| Cookie                               | Contents             | HttpOnly                | Secure | SameSite          | Path | TTL                  |
| ------------------------------------ | -------------------- | ----------------------- | ------ | ----------------- | ---- | -------------------- |
| `__Host-spareparts_customer_access`  | Access JWT           | yes                     | prod   | env (lax default) | `/`  | 15 min (access TTL)  |
| `__Host-spareparts_customer_refresh` | Refresh token        | yes                     | prod   | env (lax default) | `/`  | 7 days (session TTL) |
| `__Host-spareparts_customer_csrf`    | 32-byte random token | no (readable by design) | prod   | env (lax default) | `/`  | 7 days               |

- `__Host-` prefix applies only when `Secure` is on (production default):
  host-only, `Path=/`, no `Domain`. Non-production names drop the prefix so a
  deployment can never share cookies across postures.
- `CUSTOMER_AUTH_COOKIE_SECURE`: `true`/`false`; defaults to `NODE_ENV === 'production'`.
- `CUSTOMER_AUTH_COOKIE_SAMESITE`: `lax` (default), `strict`, or `none`.
  `none` exists for deployments where storefront and API are different sites;
  it requires secure cookies.

## CSRF strategy — double-submit cookie

- **Scope:** cookie-transport customer sessions only. Requests presenting an
  `Authorization` header bypass the check — browsers cannot attach that header
  in a cross-site form post, so bearer transport is outside the cookie CSRF
  threat model.
- **Rule:** any unsafe method (non GET/HEAD/OPTIONS) that carries customer
  session cookies must echo the readable CSRF cookie's value in the
  `x-csrf-token` header. Comparison is timing-safe via SHA-256 digests
  (`csrfTokensMatch`).
- **Fail closed:** missing or mismatched token → 403.
- **Guard placement:** `CustomerCsrfGuard` is a global `APP_GUARD` in
  `auth.module.ts` and runs before authentication resolution; it depends on
  request primitives only, never identity.
- **Exempt paths:** pre-auth endpoints that establish credentials
  (`/auth/register*`, `/auth/login`, `/auth/mfa/verify`, `/auth/invite/accept`,
  `/auth/password/reset*`, `/auth/email/verification/*`) and `/auth/refresh`
  when the body carries a bearer refresh token. Justification (in code): no
  cookie-carried authority is exercised on those paths; login-CSRF fixation is
  bounded by JSON-only bodies and the credentialed CORS origin policy.
- **Secondary barriers:** CORS allowlist with credentials; the API accepts
  JSON bodies only, so cross-site form posts fail validation before routing.
- **Stability:** the CSRF token does not rotate mid-session so concurrent
  tabs cannot invalidate each other; the cookie is reissued only to extend
  expiry alongside the refresh credential.

## Logout and revocation

- `POST /auth/logout` resolves the refresh credential from the request body
  (bearer) or the HttpOnly refresh cookie (browser), revokes the session
  family server-side, and writes a `logout` audit event. An invalid token is
  a graceful no-op; cookie clearing is unconditional.
- `POST /auth/password/change` revokes **every** session on the account —
  clients must clear local session state afterward.
- Governed revocations (staff support tools, password reset) are always final.

## Coverage evidence

- `apps/api/src/modules/customer/tests/customer.integration.spec.ts` and
  `guest-conversion.integration.spec.ts` assert the cookie jar, 403 on
  missing CSRF header, and successful mutation with the echoed token.
- `apps/api/src/auth/guards/csrf.guard.spec.ts` unit-tests the guard's
  decision matrix (safe methods, bearer bypass, exempt paths, cookie-only
  refresh, missing/mismatched token → 403).
