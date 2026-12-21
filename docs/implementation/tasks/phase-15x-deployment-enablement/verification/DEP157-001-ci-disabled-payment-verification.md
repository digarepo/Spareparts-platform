# Task: DEP157-001 — CI disabled-payment runtime verification

## Status

PROPOSED — documented follow-up, not yet implemented.

## Purpose

The `verify-api-runtime` job in `.github/workflows/deploy-images.yml` still
starts the release API with `PAYMENT_PROVIDER_DRIVER=chapa` and synthetic
test credentials. Since the disabled driver was introduced for
payment-independent staging, release verification should instead (or
additionally) start the production container with
`PAYMENT_PROVIDER_DRIVER=disabled` and no payment credentials, matching the
actual staging posture.

## Proposed scope

- Start the release API image with `NODE_ENV=production`,
  `PAYMENT_PROVIDER_DRIVER=disabled`, and no `CHAPA_*`/`TELEBIRR_*` variables.
- Assert the API boots and reaches readiness without provider credentials.
- Assert `GET /payments/methods` returns `{"methods":[]}` for guest and
  customer contexts and `401` without a customer or guest context.
- Assert `POST /payments/intents` and `POST /payments/sessions` return 503.
- Assert provider-specific webhooks (`/payments/webhook/chapa`,
  `/payments/webhook/telebirr`) are rejected.
- Assert a guest `cash_on_delivery` checkout succeeds and an online-method
  checkout is rejected before order persistence.
- Assert no `payments` rows are created by disabled-mode operations.
- Keep all existing verification (migrations, RLS, restricted runtime role,
  search, frontend surfaces, log signature scan, Sandy Bridge smoke).

## Evidence basis

The equivalent local verification already ran against the published
`fa7a692` digests and is archived under
`~/.local/share/spareparts-release-evidence/phase-15x/fa7a69276f60ef8c63c2fe759368f7736388a2c3/local-verification/`
with `verify-disabled-release.sh` and `seed.js`. The seed script is the
minimal catalog fixture (tenant, published product, variant, inventory
item) needed for the COD checkout path; it uses
`@spareparts/db/client` (`createPrismaClient`) because Prisma 7 requires a
driver adapter.

## Acceptance Criteria

- Release workflow verifies disabled-mode startup and payment fail-closed
  behavior on the published immutable digests.
- No weakening of existing release gates (provenance, SBOM, Trivy,
  architecture, runtime role checks).
