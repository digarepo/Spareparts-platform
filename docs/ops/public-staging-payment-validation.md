# Public staging payment validation (DEP156)

Preparation checklist for validating hosted payment sandbox flows against
the public HTTPS staging endpoints. Sandbox credentials only — never live
keys, never real customer data.

## Prerequisites

1. Staging stack running per `deploy/STAGING-SETUP.md` with the lean or
   full profile.
2. Public HTTPS ingress to the API: tunnel with stable hostname
   (preferred) or verified non-CGNAT port forwarding.
3. `api.env` carries sandbox credentials for the provider under test and
   `CORS_ORIGINS`/public URL variables matching the tunnel hostnames.

## Validation matrix per provider (Chapa, Telebirr)

1. **Initiation**: hosted checkout session created; redirect URL belongs
   to the provider sandbox domain.
2. **Callback authentication**: provider callback accepted only with valid
   signature/secret; forged callbacks rejected (negative test).
3. **Duplicate delivery**: replaying the identical callback payload is
   idempotent — exactly one state transition, no double ledger effect.
4. **Out-of-order/arrival races**: callback arriving before the customer
   returns, and customer return without callback, both reconcile to a
   single correct terminal state.
5. **Reconciliation**: the reconciliation pass picks up a session whose
   callback never arrives (simulated by blocking the tunnel) and converges
   it per the provider's verification endpoint.
6. **Failure handling**: provider-declined payment leaves the order in
   the correct unpaid state with no inventory or ledger side effects.

## Evidence capture

- Correlation IDs from each run recorded with outcome.
- `notification_events`/audit references for each callback.
- This file's checklist annotated per provider with pass/fail and dates;
  attach to the release record as DEP156 evidence.

## Explicit non-goals

- No load testing through the tunnel (uplink-bound, meaningless).
- No live provider credentials, ever.
- Fallback posture if a provider's sandbox cannot complete validation
  before launch: the feature availability registry marks that hosted
  provider flow `disabled`; COD and bank transfer remain enabled. This is
  a legitimate launch posture, not a failure.
