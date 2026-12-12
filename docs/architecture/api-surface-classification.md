# API surface classification and abuse-control policy

Rate limiting is a protective control only. It never determines domain truth, never completes a
partially executed mutation, and never substitutes for authentication, authorization, RLS, or
database constraints.

The implementation lives in `apps/api/src/http/rate-limit/api-surface.ts` and is consumed by the
global rate-limit interceptor. Classification is path- and method-based at the API boundary; route
additions must be classified deliberately rather than hidden behind permissive defaults.

## Surface classes

| Class            | Examples                                                           | Actor dimension                                              | Default policy                    |
| ---------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ | --------------------------------- |
| `health`         | `GET /health`, `GET /health/ready`                                 | none                                                         | exempt from request rate limiting |
| `authentication` | registration, login, refresh, logout                               | verified actor when present, otherwise client IP fingerprint | 30/minute                         |
| `webhook`        | `/payments/webhook/:provider`                                      | provider endpoint/IP fingerprint                             | 600/minute                        |
| `public_read`    | `GET /catalog/*`, `GET /search*` and other discovery reads         | client IP fingerprint                                        | 300/minute                        |
| `customer`       | customer order/cart/payment-session reads and mutations            | customer account or IP fingerprint before verification       | 240/minute                        |
| `tenant`         | tenant catalog, inventory, order, fulfillment, shipment operations | tenant account plus tenant scope                             | 600/minute                        |
| `platform`       | platform operations, reconciliation, finance operations            | platform account                                             | 300/minute                        |
| `internal`       | explicitly internal server-to-server routes when added             | internal actor/IP fingerprint                                | 120/minute                        |

Defaults are operational ceilings, not semantic quotas. They can be tuned with
`RATE_LIMIT_<CLASS>_PER_MINUTE`; invalid startup values fail fast.

## Enforcement semantics

- Redis-backed fixed-window counters are scoped by environment, route class, actor scope, hashed
  actor fingerprint, and tenant where applicable.
- The actor fingerprint is a truncated SHA-256 fingerprint. Raw account IDs, IP addresses, and full
  key material are not exposed in logs or operational output.
- Every response includes bounded `x-ratelimit-limit`, `x-ratelimit-remaining`, and
  `x-ratelimit-reset` headers when the limiter runs.
- Exhaustion returns HTTP 429 with `retry-after` before the domain handler executes.
- Redis or limiter failure returns HTTP 503. Protective-control failure is fail-closed; it must not
  silently bypass abuse prevention.
- `health` is the only current exemption so orchestration probes remain available during incidents.

## Authentication recovery lanes

Four recovery/verification routes carry stricter lanes in addition to the broad `authentication`
ceiling. These lanes never replace the broad ceiling and never change authentication or account
meaning:

| Route                                   | Actor dimensions                        | Default  | Override                                                |
| --------------------------------------- | --------------------------------------- | -------- | ------------------------------------------------------- |
| `POST /auth/password/reset`             | client IP and normalized email          | 3/minute | `RATE_LIMIT_AUTH_PASSWORD_RESET_REQUEST_PER_MINUTE`     |
| `POST /auth/password/reset/confirm`     | client IP                               | 5/minute | `RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE`     |
| `POST /auth/email/verification/resend`  | verified customer account and client IP | 2/minute | `RATE_LIMIT_AUTH_EMAIL_VERIFICATION_RESEND_PER_MINUTE`  |
| `POST /auth/email/verification/confirm` | client IP                               | 5/minute | `RATE_LIMIT_AUTH_EMAIL_VERIFICATION_CONFIRM_PER_MINUTE` |

The reset-request email counter is consumed before account lookup, so exhaustion cannot reveal
whether an account exists. Raw IPs, email addresses, account IDs, and bearer tokens are not used as
Redis key segments; only bounded actor fingerprints are stored.

## Non-bypass requirements

A new endpoint is not exempt merely because it uses an alternate spelling, nested router, or alias.
When adding routes:

1. classify the surface explicitly;
2. confirm the global interceptor applies;
3. test both authenticated and pre-authentication actor behavior where relevant;
4. never implement endpoint-local throttles that conflict with this classification without an ADR;
5. never use rate-limit state as proof of payment, order, inventory, fulfillment, or identity truth.
