# Payment Public URL and Reconciliation TODO

## Purpose

This memorandum preserves the operational context for hosted payment providers
while the platform does not yet have a stable hosted domain or public URL. It
also records the next payment-hardening implementation step.

## Current public-URL blocker

Chapa and Telebirr hosted checkout can be implemented and tested locally, but
real provider callbacks cannot reach a local API until the API is exposed
through a public HTTPS URL.

When a tunnel or deployed host becomes available, configure these exact paths:

```text
/payments/webhook/chapa
/payments/webhook/telebirr
```

If the public base URL is `https://example-public-host`, the full values are:

```sh
CHAPA_CALLBACK_URL=https://example-public-host/payments/webhook/chapa
TELEBIRR_NOTIFY_URL=https://example-public-host/payments/webhook/telebirr
```

The host is environment-specific. Do not commit real generated tunnel URLs,
provider keys, webhook secrets, or private keys.

## Chapa setup reminders

- Use webhook type `payment`.
- The Chapa webhook secret hash must exactly match `CHAPA_WEBHOOK_SECRET` in
  the server environment.
- Chapa dashboard username/password fields are not currently consumed by this
  API. If the dashboard requires them, use generated disposable values and
  store them outside the repository.
- The webhook/callback URL is server-to-server. It is not the customer-facing
  storefront return page.
- Test credentials previously exposed in conversation must not be reused for
  production and should be rotated when convenient.

## Telebirr setup reminders

Current locally available material includes the fabric app ID, app secret,
merchant app ID, merchant/short code, and merchant private-key file.

The implementation already supports startup without `TELEBIRR_NOTIFY_URL` for
local development, but a real hosted-checkout smoke requires a public notify
URL. Telebirr may also require IP whitelisting or provider-side callback
registration; confirm this with the provider when the public host exists.

A separate Telebirr/Fabric notification-verification public key was not visible
in the developer portal. The current implementation can derive the merchant
public key from the configured merchant private key for the integration model
already observed. If Telebirr supplies a distinct notification-signing public
key, configure it through `TELEBIRR_PUBLIC_KEY_PATH` without weakening
verification.

## Next implementation step

Implement provider-aware payment reconciliation jobs on branch:

```text
feat/payment-reconciliation-jobs
```

Required goals:

1. find stale initiated/processing payments and payment sessions;
2. query provider verification APIs where supported;
3. reconcile only definitive provider outcomes;
4. preserve uncertain timeout/processing states when the provider remains
   pending or cannot be queried authoritatively;
5. avoid duplicate financial transitions through existing append-only provider
   event evidence and lifecycle guards;
6. expose an operator-triggered reconciliation boundary suitable for future
   scheduled execution;
7. cover Chapa, Telebirr, sandbox, replay, timeout, failure, and late-success
   behavior in persistent tests.

Reconciliation must not infer success from elapsed time, webhook absence, or
customer return behavior. It must use authenticated server-side provider
evidence before applying financial success.

## Implementation status update

Provider-aware reconciliation has now been implemented on
`feat/payment-reconciliation-jobs`. See:

```text
docs/implementation/phase-06-payment-reconciliation-completion.md
```

The implemented boundary now has both an operator-triggered endpoint and an
automatic coordinated scheduler. Durable coverage projection and platform
operations visibility are completed in
`phase-06-payment-operations-hardening-completion.md`. The public-URL blocker
above still applies to real Chapa and Telebirr hosted-checkout smoke tests.

## Temporary Phase 6 closure state

Phase 6 is considered temporarily closed for implementation planning purposes.
The payment core, sessions, splits, escrow controls, reconciliation scheduler,
durable coverage projection, and platform operations API are implemented and
merged into local `dev`. The items below are the deliberate remainder; they are
operational validation, explicitly deferred scope, or later-phase integration
rather than missing Phase 6 implementation work.

### Resume checklist when a public HTTPS API host exists

1. Configure the exact server-to-server endpoints documented above for Chapa
   and Telebirr using the public host.
2. Run a real Chapa test-mode hosted-checkout smoke: initiate checkout,
   complete/decline the provider flow as appropriate, receive the webhook,
   verify server-side confirmation, coverage projection, and escrow creation.
3. Run the equivalent Telebirr H5/C2B smoke, including signed notification
   handling and server-side order-query reconciliation.
4. Exercise timeout/reconciliation behavior against real provider evidence
   rather than only mocked or sandbox evidence.
5. Confirm whether Telebirr requires IP allowlisting, provider-side callback
   registration, or a distinct notification-verification public key.

### Deliberately deferred or later-phase items

- Refunds and reversals remain explicitly deferred by DOMAIN-64/API-63 and
  related payment task documents; no refund routes are registered.
- Fulfillment-triggered escrow automation belongs to Phase 7 integration.
- Privacy-tiered finance/reconciliation browser UI belongs to Phase 10
  (`ADMINUI10-090`); the backend projection and read API are already present.
- Production credential rotation, secret-manager enrollment, and provider key
  inventory procedures remain operational hardening work.
- Additional payment providers should be added only behind the existing
  provider port using authoritative contracts and credentials.
- Customer payment-method routing can be refined from the merchant's live
  enabled-payment-methods inventory instead of conservative static routing.

### Security reminders before production use

- Rotate any provider credential that has appeared in chat or shell output.
- Do not commit generated tunnel URLs, webhook secrets, API keys, or private
  keys.
- Keep Telebirr private-key material in local secret storage or a secrets
  manager; repository configuration should contain paths or variable names
  only.
