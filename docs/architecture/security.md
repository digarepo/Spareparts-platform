# Security Model

Authentication and authorization are explicit and contract-driven.

Identity, role membership, and tenant scope are always resolved explicitly and
never inferred implicitly.

JWT-based authentication is used for API access. Secrets are provided via
environment variables and are never committed to source control.

## Customer browser-session cookie transport

Customer browser sessions on the storefront use a dual-transport posture.
API clients, the merchant dashboard, and the platform admin remain on the
bearer transport (tokens in the response body, `Authorization` header);
nothing about their behavior changes.

For customer-scope authentication only, a client may request
`credentialTransport: 'cookie'` on `/auth/register`, `/auth/login`,
`/auth/refresh`, and `/auth/logout`. In that posture:

- Access and refresh credentials are issued exclusively as HttpOnly,
  host-only (`Path=/`, no Domain) cookies. Production deployments use
  Secure cookies with the `__Host-` name prefix; plain-HTTP local
  development relaxes both together, so the postures can never share a jar.
- Response bodies never carry tokens. They carry only non-secret metadata:
  `accessTokenExpiresAt` (epoch milliseconds) for proactive refresh
  scheduling and the double-submit `csrfToken`. `/auth/validate` also
  surfaces `accessTokenExpiresAt`.
- Cookie transport is refused for non-customer scopes, and cookies
  presenting non-customer tokens fail closed at the guard, so merchant or
  platform authority can never enter through the browser cookie jar.
- An `Authorization` header always claims the request: when present, the
  cookie transport is ignored end to end and CSRF enforcement does not
  apply (browsers cannot attach that header in a cross-site form post).

CSRF protection is double-submit: mutations that authenticate through
customer session cookies must echo the JavaScript-readable CSRF cookie in
the `x-csrf-token` header, compared timing-safely. Requests without
customer session cookies carry no cookie authority and are exempt; safe
methods are exempt. CORS is credentialed (`credentials: true`) and remains
restricted to the configured origins — never `*`.

Refresh rotation, revocation (logout, password reset, password change),
and the rotation grace window are transport-independent. A refresh that is
definitively rejected (invalid, expired, or revoked) expires the cookie
jar; transient infrastructure failures never clear it, so an outage cannot
sign out every browser session. Configuration:
`CUSTOMER_AUTH_COOKIE_SECURE` (default true in production, forbidden to be
false there) and `CUSTOMER_AUTH_COOKIE_SAMESITE` (`lax` default, `strict`,
or `none` for cross-site deployments; `none` requires secure cookies).
