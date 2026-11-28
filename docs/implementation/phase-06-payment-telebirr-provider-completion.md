# Phase 6 Telebirr Payment Provider — Completion Record

## Scope and integration state

This record covers the Telebirr H5/C2B hosted-checkout provider implementation
on local branch `feat/telebirr-payment-provider`, cut from local `dev` after the
Chapa provider-adapter and hosted-checkout return-url fixes.

The branch implements Telebirr behind the existing provider-agnostic payment
boundary. It does **not** complete provider operations: real end-to-end hosted
payment smoke, public webhook tunnel configuration, reconciliation jobs,
refunds/reversals, EthSwitch/card providers, and finance operations remain open.

## Delivered behavior

### Telebirr provider registration and capabilities

`TelebirrPaymentProvider` is registered in the payment provider registry and can
be selected explicitly as `telebirr` or as the default through:

```sh
PAYMENT_PROVIDER_DRIVER=telebirr
```

Declared capabilities:

- hosted checkout: yes;
- direct payment intents: yes;
- multi-order payment sessions: yes;
- server-side verification: yes;
- method family: `mobile_money`;
- currency: `ETB`;
- webhook authenticity scheme: signed payload fields using RSA-PSS/SHA-256.

The sandbox provider remains forbidden in production. Selecting Telebirr without
complete configuration fails closed during module initialization or initiation;
it never falls back to another provider.

### Configuration boundary

Required server-side configuration:

```sh
TELEBIRR_ENVIRONMENT=test
TELEBIRR_FABRIC_APP_ID=<fabric app id>
TELEBIRR_APP_SECRET=<app secret>
TELEBIRR_MERCHANT_APP_ID=<merchant app id>
TELEBIRR_MERCHANT_CODE=<six-digit merchant short code>
TELEBIRR_NOTIFY_URL=https://<public-api-host>/payments/webhook/telebirr
TELEBIRR_PRIVATE_KEY_PATH=<path outside repository>
```

Optional configuration:

```sh
TELEBIRR_PUBLIC_KEY_PATH=<path outside repository>
TELEBIRR_API_BASE_URL=<environment API base URL>
TELEBIRR_WEB_BASE_URL=<environment checkout base URL>
TELEBIRR_HTTP_TIMEOUT_MS=15000
TELEBIRR_CA_CERT_PATH=<additional CA bundle path>
```

`TELEBIRR_PRIVATE_KEY` and `TELEBIRR_PUBLIC_KEY` inline variants are also
supported, but key files outside the repository are preferred. Both PEM and
Telebirr-issued bare base64 DER key material are normalized. Literal `\n` escape
sequences in PEM environment values are repaired.

The merchant public key is derived from the merchant private key when no
separate Telebirr public key is configured. This matches the integration case
where Telebirr signs using the merchant key pair. If Telebirr instead supplies
its own notification-signing public key, configure it explicitly; verification
remains fail-closed under either model.

### Hosted-checkout initiation

For direct payment intents the merchant order id is:

```text
P<payment-id>A<payment-attempt-id>
```

For payment sessions it is:

```text
S<payment-session-id>
```

Both forms are alphanumeric and preserve internal ULID identity without exposing
order secrets or customer data.

The adapter implements the H5/C2B flow:

1. obtain and cache a fabric token until shortly before expiry;
2. create a preorder at `/payment/v1/merchant/preOrder`;
3. sign the preorder request by flattening `biz_content`, ASCII-sorting fields,
   and applying RSA-PSS/SHA-256;
4. construct the hosted checkout URL locally;
5. sign exactly the five checkout fields `appid`, `merch_code`, `nonce_str`,
   `prepay_id`, and `timestamp`;
6. append `sign`, `sign_type`, `version`, and `trade_type` outside the signed
   field set;
7. return the checkout URL as a redirect client action.

The customer return URL is sent in the preorder `biz_content.redirect_url`; it
is not part of the signed checkout URL field set. Return/cancel URL origin
validation remains centralized in `PaymentsService`, so callers cannot redirect
customers to arbitrary phishing origins.

Amount conversion is exact integer-minor-unit conversion. ETB amounts are sent
as fixed two-decimal strings without binary floating-point rounding.

### TLS verification

Telebirr's test gateway serves an incomplete TLS chain. The adapter bundles the
public GlobalSign GCC R3 EV TLS CA 2025 intermediate and combines it with Node's
system root certificates. TLS verification remains enabled; the implementation
does not disable certificate verification or trust a single leaf certificate.

An additional CA bundle can be configured for future gateway rotation through
`TELEBIRR_CA_CERT_PATH`.

### Signed notification verification and normalization

Telebirr notifications are accepted at:

```text
POST /payments/webhook/telebirr
```

The endpoint returns HTTP 200 with `success: true` only after the platform has
verified and durably recorded/applied the notification. Non-2xx responses remain
retryable provider delivery failures, matching Telebirr's notification
acknowledgement contract.

Verification behavior:

- unwraps the documented `data` envelope when present;
- requires `sign` and `sign_type: SHA256WithRSA`;
- canonicalizes signed payload fields using the same flatten/sort rules;
- verifies RSA-PSS/SHA-256 with the configured merchant/Telebirr public key;
- handles Telebirr's live `transId` wire field versus signed `trans_id` alias;
- handles base64 signatures whose `+` became a space or whose padding/encoding
  varied in transit;
- rejects altered amount, order id, status, or other signed fields.

Normalization behavior:

- `Completed`, `PAY_SUCCESS`, `SUCCESS`, and `PAID` map to success semantics;
- `PAY_FAILED` and `FAILED` map to failure;
- `PAY_CANCEL`, `CANCEL`, and `CANCELLED` map to cancellation;
- unknown statuses remain append-only observations instead of guessed terminal
  truth;
- merchant order ids are parsed back into internal payment/session identifiers;
- amount and currency are converted into exact minor-unit financial evidence;
- merchant code and merchant app id echoes are validated when present;
- provider event identity is deterministic for byte-equivalent signed payment
  facts.

### Server-side verification before success

As with Chapa, a successful Telebirr notification is only a trigger. Before any
payment/session success is applied, the adapter queries:

```text
POST /payment/v1/merchant/queryOrder
```

using the merchant order id. Success is accepted only when the server-side query
reports a success status and exact amount/currency/reference evidence matches
the internal obligation. Pending or inconsistent provider states do not mutate
payment truth. Late definitive outcomes can reconcile timed-out payment attempts
through the existing lifecycle boundary without rewriting terminal failure.

Escrow controls are still created only after verified successful payment through
the existing payment-session transaction boundary. Telebirr does not bypass or
alter escrow, order, inventory, or fulfillment semantics.

## Verification performed

Automated verification passed:

- uncached Nx typecheck/test/build for all seven projects;
- final API production build and build-artifact verification;
- Telebirr provider unit tests;
- provider registry tests;
- Telebirr provider payment-session e2e test;
- direct ESLint with zero errors;
- lint tooling regression suite: 15/15 passed;
- full Prettier check;
- `git diff --check`.

The e2e coverage verifies:

- fabric-token and preorder request flow with network IO mocked;
- preorder RSA-PSS signature validity;
- exact five-field hosted-checkout signature validity;
- signed `transId`/`trans_id` notification compatibility;
- notification tamper rejection;
- server-side query verification before success;
- financial-evidence mismatch rejection;
- session success propagation;
- payment success propagation;
- escrow creation;
- duplicate notification replay safety;
- Telebirr-required HTTP 200 acknowledgement.

A local smoke check against the real Telebirr test gateway also succeeded in:

- verifying TLS using the bundled intermediate plus system roots;
- obtaining a real fabric token using the local test credentials;
- sending a signed server-side `queryOrder` request for a nonexistent random
  merchant order. The gateway reached order lookup and returned
  `60320031` (`The original order cannot be queried based on the order id`)
  rather than a signature or transport error.

No real preorder was created and no customer payment was attempted. A complete
hosted-payment smoke still requires a public HTTPS notification URL and a real
Telebirr test payment flow.

## Required before live test smoke

1. Expose the API through a public HTTPS tunnel or deployed host.
2. Set exactly:

   ```sh
   TELEBIRR_NOTIFY_URL=https://<public-host>/payments/webhook/telebirr
   ```

3. Restart the API after changing the environment.
4. Select `telebirr` explicitly per payment or set:

   ```sh
   PAYMENT_PROVIDER_DRIVER=telebirr
   ```

5. Use an allowed storefront HTTPS return origin in
   `PAYMENT_RETURN_ALLOWED_ORIGINS`.

The current local `.env` has the credential field family and private-key path,
but still needs `TELEBIRR_NOTIFY_URL` before provider startup can succeed when
Telebirr is selected.

## Remaining explicitly open

- Real end-to-end test-mode checkout and payment completion.
- Public tunnel/deployment wiring for Telebirr notifications.
- Confirmation of which key pair signs production/test notifications.
- Provider-specific reconciliation jobs for stale processing sessions.
- Refunds/reversals, still deferred by the phase documents.
- Finance/reconciliation operational surfaces.
- EthSwitch/card provider adapters.
