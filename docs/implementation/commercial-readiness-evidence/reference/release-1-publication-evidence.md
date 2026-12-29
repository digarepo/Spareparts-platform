# Release 1 publication evidence

Status: verification complete; deployment requires the
documented manual migration-approval path. Nothing in this document is a
production deployment authorization.

## Release identity

- Source commit: `e28f5c48108147f882ad59a6d5ea898f9186e703` (dev)
- Baseline: DIGA release `be7cbc6`
- Image authority: digest-pinned ghcr.io references recorded below; tags are
  never deployment authority

## Immutable image digests

Recorded from the release lane evidence artifacts for the exact source
commit (see "CI and runtime verification" below):

| image              | digest                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| api                | `ghcr.io/digarepo/spareparts-api@sha256:b0369638403b846e5976ac357e5911078b2e465254cea14d7fe464d6991b9ae0`                |
| storefront         | `ghcr.io/digarepo/spareparts-storefront@sha256:3dced3ee276acd083d4e746c8c08ca09d90631f19ec7ee3c9d7a76f778247208`         |
| merchant-dashboard | `ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:078d0d9b9dc6ea517462af208b982c23c8974cb2428bef5992b38edc9e899ab7` |
| platform-admin     | `ghcr.io/digarepo/spareparts-platform-admin@sha256:d4942d0a0207340ae64c9498b9f766847c99e301184d996688f2b4efd3e41c60`     |

## CI and runtime verification evidence

- ci workflow on the release commit: quality gates, lint, test, typecheck
- release-staging lane on the release commit: eligibility, image builds,
  vulnerability scans (zero CRITICAL/HIGH after the mysql2 correction),
  api runtime verification
- scan-correctness evidence: the first lane run correctly refused the
  vulnerable mysql2 3.24.4 images; the corrected run published scan-clean
  images. The gate is live and consequential, not decorative.

## Full regression evidence on the exact release commit

- full API suite: 126 files, 1090/1090 tests passed, exit 0 in quiet
  conditions on the exact release commit; dev CI fully green on the same
  commit (quality gates, lint, typecheck, test)
- merchant dashboard suite: 40 files, 235/235 passed
- production-shaped order lifecycle acceptance: exit 0 on the integrated
  content, terminal lifecycle with audit evidence, disposable topology
  provisioned exactly per the deployment runbook

## Provisioning and upgrade verification

- fresh provisioning rehearsal: 74/74 migrations + 65/65 RLS files +
  5/5 ops provisioning files apply cleanly in canonical order on an empty
  database (runtime-login-role.sql requires its documented
  `-v app_db_password` invocation contract)
- populated upgrade rehearsal from baseline be7cbc6: 65/65 baseline
  migrations applied, representative data seeded (40 orders across states
  and tenants, 20 stock movements, inventory, accounts), then 9/9 release
  delta migrations applied cleanly over the live data: 40/40 orders intact
  with the version column backfilled, all movements and tenants intact
- ordered RLS application on the upgrade path: 58/58 baseline files then
  5/5 delta files clean

## Required migrations relative to be7cbc6

1. 20261222120000_shipment_item_returns
2. 20261224100000_physical_inventory_sales_counts
3. 20261224103000_physical_inventory_count_index_correction
4. 20261224110000_tenant_scoped_physical_operation_identity
5. 20261224130000_physical_inventory_count_latest_index
6. 20261224140000_order_event_outbox_delivery
7. 20261225100000_merchant_notification_channels
8. 20261225140000_confirmation_policy_shadow
9. 20261225160000_merchant_tenant_logo

## Required RLS files relative to be7cbc6

1. 098-shipment-item-return-policies.sql
2. 100-physical-inventory-evidence-policies.sql
3. 101-order-event-delivery-policies.sql
4. 102-merchant-notification-channel-policies.sql
5. 103-confirmation-policy-policies.sql

## Required environment configuration changes

All fifteen are additive with safe defaults; the release behaves exactly
like the baseline when none are set. Operator-configured values are
deployment decisions, not release requirements.

| variable                                                                    | default posture                                                   | purpose                                                                                |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ORDER*EVENT_DELIVERY_WORKER*\* (5 vars)                                     | worker scheduling configured per deployment; safe bounds enforced | durable notification delivery worker cadence, batch, lease                             |
| WEB_PUSH_VAPID_PUBLIC_KEY / PRIVATE_KEY / SUBJECT                           | absent = push channel disabled                                    | web push activation; generation procedure in docs/deployment/web-push-notifications.md |
| SMS_FALLBACK_ENABLED / PROVIDER / TENANT_DAILY_LIMIT / COST_PER_MESSAGE_ETB | disabled; only the controlled fake adapter exists in the pilot    | escalation fallback                                                                    |
| ORDER_CONFIRMATION_POLICY_MODE                                              | shadow                                                            | shadow is non-enforcing by design; enforced fails loudly                               |
| ORDER_CONFIRMATION_SHADOW_INTERVAL_MS                                       | bounded default                                                   | shadow evaluation cadence                                                              |
| RATE_LIMIT_ORDER_EVENT_REPLAY_PER_MINUTE                                    | bounded default                                                   | replay endpoint protection                                                             |

## Resource impact assessment

DIGA constraints (768M API container ceiling, shared host) were assessed in
the independent review:

- the delivery worker is in-process, batch-bounded, and lease-fenced;
  measured per-pass envelope documented in FINAL-INDEPENDENT-REVIEW.md;
  interval, batch size, and concurrency are operator-tunable within enforced
  bounds
- notification latency stage-differentiated distribution over 30 samples:
  median 1033ms, p95 1087ms, p99 1161ms, max 1184ms commit-to-inbox
  including production-cadence polling, inside the 5 second pilot goal
- image sizes unchanged in shape; the mysql2 override does not alter the
  runtime dependency surface in use
- new tables are append-only with bounded growth per order volume; the
  notification inbox requires the documented retention decision post-pilot

## Deployment and rollback compatibility

- deployment path: manual approval flow per deploy/DIGA-RUNBOOK.md because
  the release contains DROP INDEX IF EXISTS statements in index-correction
  migrations; the automatic lane correctly refuses publication by design
- rollback analysis in the independent review: the channel constraint
  widening is backward-compatible; rollback of the notification channel
  migration requires the worker-drain operational step documented in
  FINAL-INDEPENDENT-REVIEW.md
- all other migrations are additive or index-only; no data rewrites exist
- the promoter (when installed) applies only signed sequenced releases;
  Release 1 predates promoter operation and deploys through the proven
  manual machinery it consumes

## Real-device acceptance checklist

docs/deployment/web-push-notifications.md section 4 carries the procedure:
iPhone iOS 16.4+ Home Screen installation requirement, Android Chrome,
permission-denied and unsupported states, fallback verification against the
durable inbox. Real-device push delivery remains unverified until an
operator executes that checklist with production VAPID keys.

## Invalidation rule

Any subsequent application change produces a new source commit, new image
digests, and a new monotonic lane sequence; the previous release candidate
is superseded and cannot be promoted. Documentation-only changes are the
only exception and correctly produce no new deployment artifacts.

## Remaining human decisions

1. Approve the Release 1 migration set for deployment through the manual
   approval path (the DROP INDEX classification).
2. Generate production VAPID keys and configure worker cadence per the
   runbook, or accept inbox-only notifications for the pilot start.
3. Execute the real-device acceptance checklist.
4. Decide the merchant notification inbox retention policy post-pilot.
5. Configure the production GitHub Environment reviewers before any
   production lane activation.
6. Decide whether the diga-promoter host installation proceeds at all
   (INSTALL.md; revocation is one command).
7. Real SMS provider procurement or explicit pilot exclusion.
8. Production deployment and main promotion remain operator authorization
   gates outside this program.
