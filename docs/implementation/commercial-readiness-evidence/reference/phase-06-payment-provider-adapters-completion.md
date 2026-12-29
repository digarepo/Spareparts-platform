# Phase 6 Payment Provider Adapters — Completion Record

## Scope and integration state

This record covers the provider-adapter implementation on local branch
`feat/payment-provider-adapters`, cut from the reviewed payment-session/escrow
state in local `dev`. The branch is local-only at the time of writing and has
not been merged or pushed.

Relevant commits:

- `ceb849e fix(tests): isolate payment persistence fixtures`
- `ba1d6a3 feat(payments): implement chapa hosted checkout provider adapter`

This phase adds the first real provider adapter, Chapa v2 hosted checkout,
behind the existing provider-agnostic payment boundary. It also formalizes
provider registration, capability validation, credential validation, raw-body
webhook verification, and server-side payment verification. It does **not**
complete all provider work: Telebirr, EthSwitch/card providers, credential
rotation operations, live-provider smoke credentials, refunds/reversals, and
provider-specific reconciliation jobs remain open.

## Delivered behavior

### Provider port formalization

`domains/payments/src/provider/payment-provider.port.ts` now defines explicit
provider capabilities and provider-specific webhook translation requirements:

- hosted-checkout support;
- direct payment-intent support;
- payment-session support;
- server-side verification support;
- webhook signature scheme;
- supported payment-method families;
- supported currencies.

The port remains provider-agnostic. Providers own network IO and native payload
translation; they do not make order, inventory, fulfillment, escrow, or payment
meaning decisions.

The webhook port now supports:

- exact raw request bytes as `Uint8Array` for providers whose signatures cover
  the wire body;
- provider-native webhook normalization into the platform envelope;
- optional server-side payment verification before successful financial state
  is applied.

Using `Uint8Array` rather than a Node-only concrete type keeps the domain
boundary runtime-neutral while remaining compatible with Nest/Express `Buffer`
wire data.

### Provider registry and configuration validation

`apps/api/src/modules/payments/providers/payment-provider.registry.ts` is now
the explicit provider-selection boundary.

Behavior:

- `PAYMENT_PROVIDER_DRIVER` selects the default provider;
- the default remains `sandbox` outside production;
- sandbox is fail-closed in production;
- unregistered drivers fail fast during module initialization;
- customer requests may choose only a registered provider name;
- customers cannot supply provider credentials, URLs, references, amounts, or
  provider payload truth;
- method, currency, direct-intent, and session support are checked against
  explicit capabilities before initiation.

At the completion of that adapter branch, Telebirr was deliberately **not**
registered yet. Telebirr is now implemented in the follow-up phase recorded in
`phase-06-payment-telebirr-provider-completion.md`; the fail-closed registry
boundary remains unchanged.

### Chapa v2 hosted checkout adapter

`apps/api/src/modules/payments/providers/chapa-payment.provider.ts` implements
Chapa v2 hosted checkout for both:

- one-order direct payment intents;
- multi-order customer-facing payment sessions.

Implemented behavior:

- `POST /v2/payments/hosted` against `https://api.chapa.global/v2` by default;
- server-side private-key bearer authentication;
- deterministic SHA-256 operation keys in the required `Idempotency-Key`
  header;
- integer minor-unit amounts exactly as Chapa v2 documents;
- minimum provider amount validation;
- unique 20-character lowercase alphanumeric merchant references with
  rejection-sampled, non-modulo-biased randomness;
- internal payment/session identifiers carried only in provider metadata;
- checkout redirect URL returned as an opaque client action;
- Chapa payment reference extracted from the returned checkout URL and stored
  as opaque provider evidence;
- merchant reference, Chapa reference, checkout creation/expiry evidence, and
  environment stored in internal provider payload audit data;
- bounded HTTP requests with a configurable timeout;
- HTTPS-only provider/callback URL validation;
- test/live key-environment mismatch rejection.

The adapter currently declares ETB support because the platform's order and
payment truth is ETB-scoped. Additional currencies must be enabled explicitly
only after confirming the merchant's enabled Chapa payment methods, limits,
and platform currency semantics.

For `mobile_money`, the adapter currently prefers the stable documented
`telebirr` Chapa checkout slug. Card and bank-transfer requests do not invent
undocumented slugs; Chapa hosted checkout can present the enabled methods for
the merchant account. This is method-family routing, not a new payment-meaning
boundary.

### Chapa credential model

The server-side integration requires only:

```sh
PAYMENT_PROVIDER_DRIVER=chapa
CHAPA_ENVIRONMENT=test
CHAPA_PRIVATE_KEY=<server-side private key>
CHAPA_WEBHOOK_SECRET=<webhook secret configured for the webhook>
CHAPA_CALLBACK_URL=https://<public-api-host>/payments/webhook/chapa
```

Optional configuration:

```sh
CHAPA_API_BASE_URL=https://api.chapa.global/v2
CHAPA_HTTP_TIMEOUT_MS=10000
```

Important boundaries:

- the Chapa public key is not required for server-created hosted checkout;
- the Chapa encryption key is not required because direct card charge is not
  implemented;
- webhook verification uses the webhook secret configured for the webhook, not
  the hosted-checkout API key;
- credentials must live only in local/secret-manager environment configuration;
  they must never be committed or pasted into chat, tests, fixtures, logs, or
  documentation.

The Chapa test credentials previously pasted into chat must be treated as
exposed and rotated/regenerated before any meaningful use. Only dummy literal
values appear in repository tests.

### Raw-body webhook verification

Nest is now created with `rawBody: true`, and the webhook controller supports:

- the original sandbox endpoint: `POST /payments/webhook`;
- provider-native endpoints such as `POST /payments/webhook/chapa`.

For Chapa:

- signature header: `x-chapa-signature`;
- algorithm: lowercase-hex HMAC-SHA256;
- key: configured Chapa webhook secret;
- message: exact raw HTTP request body bytes;
- comparison: constant-time;
- reparsed or reserialized JSON is never accepted as signature input.

If exact raw bytes are unavailable, verification fails closed.

### Chapa webhook normalization and lifecycle mapping

Authenticated Chapa payment webhooks are translated into the platform's
provider-agnostic envelope. The adapter validates:

- `webhook_type === "payment"`;
- documented event/status consistency;
- webhook `mode` matches configured `CHAPA_ENVIRONMENT` when mode is present;
- internal ULID metadata shape before using internal identifiers.

Mappings:

- `payment.success` → `payment.succeeded`;
- `payment.failed` and `payment.blocked` → `payment.failed`;
- `payment.cancelled` → `payment.cancelled`;
- `payment.incomplete` → `payment.timeout` because timeout/abandonment is not
  proof of final financial failure;
- `payment.auth_needed` → `payment.processing`;
- unknown events remain append-only observations.

Because Chapa does not provide a durable unique webhook delivery id in the
payment payload, the provider event id is a SHA-256 hash of the exact raw body.
Identical byte-for-byte retries dedupe through the existing append-only inbox.
Byte-different redeliveries may create separate observations, but terminal-state
transition guards prevent rewriting financial truth.

### Server-side verification before success

A Chapa success webhook is treated as a notification, not proof. Before payment
or session success can be applied, the API calls:

```text
GET /v2/payments/{paymentReference}/verify
```

Success is accepted only when:

- verification payment status is exactly `SUCCESS`;
- amount in integer minor units matches the internal obligation/session total;
- currency matches;
- the Chapa reference matches the stored provider reference when present;
- the merchant reference matches the stored initiation evidence when present.

The webhook's own amount/currency evidence is also compared when present.

Verification happens before inserting a new inbox row for the success event.
Therefore a transient verification-network failure or not-yet-definitive
provider state does not poison replay deduplication. A signed event whose
financial evidence contradicts server verification is stored as a failed inbox
row and never mutates payment truth.

### Cancellation lifecycle support

The provider-event mapper now supports `payment.cancelled` explicitly:

- payment/session state becomes `cancelled`;
- direct attempts become terminally failed;
- cancellation does not cancel or rewrite orders;
- a fresh customer retry remains possible through a new payment/session because
  cancelled payments are not active obligations.

### Test isolation

The API test cleanup list now includes payment sessions, splits, escrow
controls, payments, attempts, and provider inbox rows. This removes stale
provider-reference uniqueness leakage between tests and preserves honest test
isolation.

## Verification performed

Environment used the disposable PostgreSQL/Redis test services documented in
`docs/engineering/TESTING-PRINCIPLES.md`.

Passed on the committed implementation:

- uncached Nx typecheck/test/build for all seven projects;
- API suite: **229/229 tests passed**;
- targeted provider suites: **14/14 tests passed**:
  - Chapa adapter unit tests;
  - provider registry tests;
  - Chapa HTTP/provider-webhook e2e;
- existing sandbox payment and payment-session e2e suites remained green;
- root ESLint completed with **0 errors** (existing warning backlog only);
- Prettier check passed;
- lint regression suite: **15/15 passed**;
- `git diff --check` passed;
- secret scan of repository content found none of the exposed credential
  fragments.

The Chapa e2e uses mocked network IO but the real HTTP API surface, real Nest
raw-body behavior, real database persistence, real RLS execution context, and
real HMAC calculations. It proves:

- hosted checkout initiation request shape;
- redirect client action;
- merchant-reference bounds;
- provider/session persistence;
- exact raw-body webhook authentication;
- tampered/re-signed mismatch rejection;
- verification-amount mismatch rejection without payment mutation;
- successful server-side verification before success;
- escrow creation after verified success;
- exact retry deduplication.

## Important limitations and open work

1. **No live Chapa smoke has been performed yet.** The adapter is
   implemented from the current v2 documentation and mocked-provider tests. A
   real test-mode initiation/verification smoke still requires non-exposed test
   credentials and a configured webhook secret/public callback URL.

2. **Telebirr is intentionally not implemented yet.** Publicly accessible
   Telebirr integration material is inconsistent/unofficial, and the correct
   implementation requires the merchant onboarding contract, sandbox
   credentials, RSA key format, signing canonicalization, notification shape,
   and order-query semantics. Implementing a financial adapter speculatively
   from unverified third-party documentation would not meet the payment
   correctness bar. The registry/provider port boundary is ready for a Telebirr
   adapter once official artifacts and credentials are available.

3. **Chapa split-payment/subaccounts are not used.** The platform's current
   meaning is customer-payment collection plus explicit per-tenant escrow
   controls. Chapa subaccount split rules are settlement distribution behavior
   and must not be mixed with escrow semantics without a treasury/settlement
   design.

4. **Refund and reversal support remains deferred** as in the phase task
   documents. Chapa refund webhooks/API are not part of this slice.

5. **Webhook crash/reprocessing recovery remains a broader platform concern.**
   The existing inbox dedupes exact retries and transition guards prevent
   terminal rewrites, but a generalized reconciliation worker is still needed
   for events inserted and then interrupted before processing, stale processing
   sessions, and provider timeout reconciliation.

6. **Payment-method routing is conservative.** `mobile_money` prefers Chapa's
   documented `telebirr` slug. More precise method-family routing should use the
   merchant's live enabled-payment-methods inventory rather than hard-coded
   guesses.

7. **Operational credential rotation/secret-manager integration remains open.**
   This phase validates environment configuration but does not implement a
   credential rotation workflow.

## Required real test-mode validation before production use

After rotating the exposed test credentials and placing replacements only in
local/secret-manager configuration:

1. configure `CHAPA_PRIVATE_KEY`, `CHAPA_ENVIRONMENT=test`, and
   `CHAPA_WEBHOOK_SECRET`;
2. expose the API through an HTTPS tunnel or deployed test environment;
3. set `CHAPA_CALLBACK_URL` to `/payments/webhook/chapa` on that public host;
4. configure the same webhook endpoint/secret in the Chapa dashboard if the
   dashboard requires account-level webhook registration;
5. initiate a small ETB payment session;
6. confirm the hosted checkout response and redirect;
7. complete/fail/timeout test payments as Chapa test mode permits;
8. confirm webhook signature acceptance, server-side verification, idempotent
   retries, payment/session state, and escrow creation;
9. verify no secrets or complete customer payment data appear in logs.

Only after that evidence exists should `PAYMENT_PROVIDER_DRIVER=chapa` be used
in a deployed shared environment.
