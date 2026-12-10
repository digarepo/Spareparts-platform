# Threat model: Spareparts platform

**Version / date:** v1, 2026-12-08 · **Phase:** 13 / SEC13-001
**Scope:** the whole MVP platform — storefront, merchant dashboard, platform admin, NestJS API, Postgres (RLS), Elasticsearch, Redis, mail and payment providers. One model because the boundaries are platform-level, not feature-level.
**Out of scope:** deployment infrastructure not yet defined (load balancer, WAF, CI/CD hardening), non-MVP domains.

This document operationalizes Domain AC (`docs/architecture/blueprints/290-domain-ac-security-hardening-threat-boundaries.md`). Hardening constrains how the system operates, never what it means.

## Assets and actors

**Assets:** password credentials (argon2 hashes) and sessions, TOTP secrets and recovery codes, tenant catalog/inventory/order data, customer PII (E.164 phones, addresses, guest carts), payment obligations and provider references, signing secrets (JWT, webhook HMAC, media intent HMAC, Resend key), audit evidence, availability.

**Actors:** anonymous public visitors, guests (token-bearing carts), customers, tenant staff (6 roles), platform staff (support/admin), internal system actors (`isInternalSystem` cron/scheduler), payment providers, mail provider, operators with production access.

**Actor kinds at the DB boundary:** `public`, `tenant`, `platform`, `customer`, `system` — installed as `app.*` GUCs inside every RLS transaction by `AuthContextManager` (`apps/api/src/prisma/auth-context.extension.ts`).

## Assumptions

1. TLS terminates upstream of the API; the API trusts nothing on the wire except bearer JWTs and provider signatures. (Challenge for Phase 15: confirm edge TLS + security headers.)
2. `spareparts_app` can only influence RLS through `set_config` inside transactions the API code opens — actor kind/tenant/customer claims always originate server-side from verified JWT claims, never from request input. Any code path that accepted actor claims from a client would violate this and is a defect.
3. Postgres, Redis, and Elasticsearch sit on a trusted network segment; "internal" is still modeled as compromisable per zero implicit trust.
4. Payment truth comes only from provider server-side verification, never from webhook payloads alone.

## Data flow diagram

```mermaid
flowchart LR
  subgraph Internet[Untrusted: Internet]
    U[Storefront / dashboard / admin browsers]
    G[Guest browser]
    P[Payment providers: chapa / telebirr]
    M[Resend]
  end
  subgraph Edge[Boundary: HTTP edge]
    API[NestJS API :3000<br/>AuthGuard -> ScopesGuard -> PermissionsGuard<br/>RateLimitInterceptor, CsrfGuard]
  end
  subgraph Trusted[Trusted: runtime]
    W[Schedulers: payments reconciliation,<br/>search projection sync]
    DB[(Postgres + RLS<br/>app.* GUCs per actor)]
    ES[(Elasticsearch)]
    RD[(Redis: rate limits)]
    FS[(Media store: fs / S3)]
  end
  U -- "HTTPS: JWT access+refresh, CSRF header" --> API
  G -- "HTTPS: guest cart token" --> API
  P -- "HTTPS webhook (HMAC)" --> API
  API -- "SQL, GUC-scoped tx" --> DB
  API -- "HTTP: query/upsert docs" --> ES
  API -- "Redis: counters" --> RD
  API -- "HMAC-signed upload intents" --> FS
  API -- "HTTPS: send mail (log in dev)" --> M
  W -- "pg_try_advisory_xact_lock,<br/>system actor tx" --> DB
```

## Trust boundaries, enforcement, and failure semantics

| Boundary                 | Enforcement points                                                                                                                                                                         | Failure semantics                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Unauth ↔ auth            | `AuthGuard` + JWT verify, session table (`app.insert_auth_session`), `withPublicReadContext` for anonymous reads                                                                           | No valid token/context → 401; reads without context fail closed (`AUTH_CONTEXT_REQUIRED`) |
| Guest ↔ customer         | `guest_sessions` SHA-256 token hash, synthetic `guest:<ulid>` customerId, bootstrap `app.*` SECURITY DEFINER functions                                                                     | Wrong/absent token → no session; guest rows RLS-isolated                                  |
| Tenant ↔ tenant          | RLS `tenant_id = app.current_tenant_id()` + FORCE RLS on all tenant tables; `PermissionsGuard` tenant scope                                                                                | RLS denies silently; no tenant context → empty results                                    |
| Tenant ↔ platform        | `scope` claim + `PermissionsGuard` (`@RequiresPermission`), scope-composite permission codes                                                                                               | Missing grant → 403 before any data access                                                |
| Customer ↔ merchant data | RLS customer policies + published-status visibility filters                                                                                                                                | Customer sees only published/own rows                                                     |
| External ↔ internal      | Provider webhook HMAC verify (sandbox `canonical-json-hmac`, chapa `raw-body-hmac`, constant-time); media HMAC-signed intents                                                              | Bad signature → reject; truth only via provider `verifyPayment`                           |
| Ops ↔ runtime            | Governed mutations: `act:search-governance` + `REINDEX <alias> v<N>` confirmation + advisory lock + audit; policy deployment recorder on separate trusted `POLICY_DEPLOYMENT_DATABASE_URL` | Stale confirmation/build race → conflict; audit row on every governed change              |
| User ↔ system            | `isInternalSystem` contexts created only inside schedulers (`pg_try_advisory_xact_lock`), never from requests                                                                              | No request path can claim the system actor                                                |

## Threats

| ID  | Element / flow                               | STRIDE  | Threat                                                | Existing mitigation                                                                                                                                                               | Risk                             | Response                                                                                |
| --- | -------------------------------------------- | ------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------- |
| T1  | `POST /auth/*`                               | S, D    | Credential stuffing / password brute force            | `RateLimitInterceptor` global 30/min IP + strict `/auth/login` lane 10/min keyed by IP and normalized email (`http/rate-limit/`), argon2 hashing, generic 401s, 429 + retry-after | Low                              | Accept; lanes consumed before credential check so failures stay non-informative         |
| T2  | `/auth/mfa/verify`                           | S, D    | TOTP/recovery-code brute force over 6-digit space     | 6-digit codes, argon2-hashed recovery codes, ±1-step window, 5-min `mfa_challenge` ticket, strict lane 10/min keyed by IP and hashed ticket                                       | Low                              | Accept                                                                                  |
| T3  | Payment webhooks                             | S, T, R | Forged webhook marks obligations paid; replay         | HMAC signature verify constant-time; append-only provider-event inbox; reconciliation re-verifies against provider API (`payment-reconciliation.service.ts`)                      | Low                              | Accept; SEC13-042 adds attempt-abuse bounds                                             |
| T4  | Tenant-scoped reads/writes                   | E, I    | Cross-tenant IDOR via ids in path/body                | RLS `tenant_id` + FORCE on every tenant table (`packages/db/rls/*.sql`), GUCs set only inside `withRlsTransaction`                                                                | High (impact) / Low (likelihood) | Mitigate: SEC13-020 IDOR/leakage regression suite across every tenant surface           |
| T5  | Permission enforcement                       | E       | Tenant actor gaining `act:*` or platform scope        | `PermissionsGuard` evaluates grants in caller's own scope; mandatory MFA for `act:*` accounts; owner-invariant on last owner                                                      | Medium                           | Accept; covered by SEC13-020 regression checks                                          |
| T6  | `app.*` GUC context                          | S, E    | Actor-kind/tenant claims spoofed to defeat RLS        | Claims derive from verified JWT server-side in `AuthContextManager`; no request input is copied into GUCs                                                                         | High (impact)                    | Mitigate: SEC13-020 tests assert GUC provenance; keep claim installation code-path-only |
| T7  | Public catalog/search                        | D, I    | Search scraping, enumeration, inferred stock          | `RateLimitInterceptor` surface policies + strict `/search*` lane 60/min IP+account; published-only docs + `status:published` term filter                                          | Low                              | Accept                                                                                  |
| T8  | Cart/checkout                                | D       | Cart hoarding, checkout spam, stock probing           | `CART_MAX_LINES`=100 explicit rejection, cart lane 60/min, checkout lane 10/min IP+account, guest token-hash sessions, transactional inventory-backed conversion                  | Low                              | Accept                                                                                  |
| T9  | Payment initiation                           | D       | Attempt spam triggering provider calls/cost           | Payment-attempt lane 10/min IP+account; `IdempotencyService` on intent/session creation (header/body mismatch rejected); provider verify never trusts webhooks                    | Low                              | Accept                                                                                  |
| T10 | `/admin/search/reindex`, config writes       | T, R, D | Operator abuse/misuse of index or relevance           | `act:search-governance`, exact `REINDEX <alias> v<N>` confirmation, advisory lock, `search_audit_log`, capped config reads (100)                                                  | Low                              | Accept; audit is append-only evidence                                                   |
| T11 | Media uploads                                | T, I    | Malicious/oversized binary, unauthorized asset access | HMAC-signed intents, confirm-time size verification, capability-key serving, `public_read_active_product_media` exposes only active assets                                        | Low                              | Accept                                                                                  |
| T12 | Error/log surfaces                           | I       | PII, secrets, or internals leaked via errors/logs     | Contract-parsed envelopes; audit explorers project no customerId/payloads; mail send failures isolated                                                                            | Medium                           | Mitigate: SEC13-021 inference guardrails + review error surface                         |
| T13 | Aggregation/timing side channels             | I       | Cross-tenant inference from counts, ordering, latency | RLS denies at row level; aggregates are per-context                                                                                                                               | Medium                           | Mitigate: SEC13-021 explicit guardrails + tests                                         |
| T14 | JWT/session lifecycle                        | S, R    | Stolen access/refresh token reuse                     | Short-lived access tokens, refresh families, `mustChange` revocation on all sessions after password change, `mfa_challenge` tickets                                               | Low                              | Accept                                                                                  |
| T15 | Secrets (JWT, webhook, Resend, DB URL)       | I, E    | Secret leakage enables full impersonation             | Env-only configuration, `.env` gitignored, no secrets logged                                                                                                                      | High (impact)                    | Mitigate: SEC13-060 inventory + rotation plan; verify no secret reaches logs            |
| T16 | Schedulers (reconciliation, projection sync) | E, D    | Duplicate/abused internal execution                   | `pg_try_advisory_xact_lock`, env-gated enablement, system actor RLS policies                                                                                                      | Low                              | Accept                                                                                  |
| T17 | Elasticsearch unavailability/mismatch        | D, I    | Stale or unauthorized documents served                | Docs carry `status`; visibility filters; `index-status` warnings; outbox replay restores freshness                                                                                | Low                              | Accept                                                                                  |
| T18 | Dependencies / supply chain                  | T       | Malicious or vulnerable npm package                   | `package-lock.json` pinned; dependabot alerts (2 high outstanding)                                                                                                                | Medium                           | Mitigate: SEC13-200 includes audit gate; supply-chain audit skill available             |
| T19 | Repudiation of governed/financial actions    | R       | Actor denies privileged or payment action             | `auth_events`, `search_audit_log`, `catalogMutationAudit`, `platform_audit_events`, `notification_events` append-only                                                             | Low                              | Accept; keep audit writes transactional with mutations                                  |
| T20 | CSRF on session-bearing routes               | S, T    | Cross-site state change via ambient cookies           | `CsrfGuard` cookie/header double-submit token (`auth/guards/csrf.guard.ts`)                                                                                                       | Low                              | Accept; SEC13-003 hardens cookie posture                                                |

## Missing / planned controls (phase inputs)

- ~~Security headers + CSP~~ — **done (SEC13-002)**: `securityHeadersMiddleware` on every API response; `documentSecurityHeaders` on all three apps (vite serving layer for the SPA dashboards, per-request response headers for the SSR storefront); the storefront CSP carries a per-request nonce in `script-src` because React Router hydration bootstraps inline — strict nonceless `script-src 'self'` was found to render every SSR page dead (caught by the first Playwright e2e, fixed in phase 14). Bootstrap scripts live in `public/` static files; `unsafe-inline` appears only in dev for vite's fast-refresh preamble. Static assets still need the same headers at the edge in deployment.
- ~~Explicit auth lockout/backoff beyond the broad ceiling~~ — **done (SEC13-004)**: strict `/auth/login` (IP + email) and `/auth/mfa/verify` (IP + ticket digest) lanes, 429 + retry-after, all counters hashed.
- Cross-tenant IDOR/leakage regression suite → SEC13-020.
- Aggregation/timing inference guardrails → SEC13-021.
- Abuse controls for search scraping, cart hoarding, payment attempts → SEC13-040/041/042.
- ~~Secrets inventory + rotation plan~~ — **done (SEC13-060)**: `docs/security/secrets-inventory.md`.
- Webhook replay-window check (provider-dependent) → carry to real-provider onboarding; sandbox/chapa verify + reconciliation already bounds forged-event risk.

## Actions

- [x] SEC13-002 headers/CSP middleware
- [x] SEC13-004 lockout + per-ticket MFA attempt bound
- [x] SEC13-020 IDOR regression coverage on tenant surfaces
- [x] SEC13-021 inference guardrails
- [x] SEC13-040/041/042 abuse controls
- [x] SEC13-060 secrets inventory/rotation
- [x] SEC13-200 baseline smoke + sign-off (`tooling/security-baseline-smoke.mjs`, dev sign-off PASS 10/10)

## Accepted risks

| ID  | Rationale                                                                        | Approver | Review by |
| --- | -------------------------------------------------------------------------------- | -------- | --------- |
| T10 | Governed writes are already confirmation-gated, serialized, and audited          | platform | Phase 17  |
| T16 | Internal schedulers are lock-guarded and env-gated; residual risk is operational | platform | Phase 17  |

## Validation

- DFD built from `main.ts`, `app.module.ts` interceptor/guard chain, `auth-context.extension.ts`, provider adapters, scheduler files — not from the diagram alone.
- Every "existing mitigation" cites a file or config; anything unverified is listed under missing controls, not as a mitigation.
- Review this doc in any PR that adds a boundary crossing (new provider, new actor kind, new external fetch).
