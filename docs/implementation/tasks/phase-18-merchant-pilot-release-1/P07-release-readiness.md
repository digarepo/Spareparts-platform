# P07: Pilot evidence materials and release readiness report

Status: release-candidate readiness assessment for LeMekina Release 1. Every claim is backed by local verification evidence referenced below. Nothing in this program was staged, deployed, merged, or externally communicated.

## 1. What Release 1 is

A pilot-ready merchant operations baseline: merchants record physical inventory truthfully, receive durable order notifications across channels with escalating interruption, and operate from phones with brand-consistent accessible interfaces — while a shadow confirmation policy measures what automatic confirmation would do without ever touching a real order. Authorization, tenancy, and audit boundaries are enforced at the database, not by convention.

## 2. Open pull requests (review order matches dependency order)

| PR   | Scope                                        | Headline evidence                                               |
| ---- | -------------------------------------------- | --------------------------------------------------------------- |
| #162 | Failed-delivery custody correction           | pre-existing workstream; migration union verified               |
| #174 | P02 physical inventory records               | API 977/977, dashboard 222/222 at time of merge candidate       |
| #175 | P03 durable order events and delivery worker | API 1001/1001, restore proof, latency p95 evidence              |
| #176 | P04 merchant notification channels           | API 1034/1034, browser 2/2, end-to-end latency median 1044ms    |
| #177 | P05 shadow confirmation policy               | API 1063/1063, gate enforced-fails-loudly, opt-in audit e2e 5/5 |
| #178 | P06 visual consistency                       | browser matrix 24/24 on Chromium AND WebKit, dashboard 213/213  |
| #179 | CI/CD pull-based deployment architecture     | design + disposable POC 5/5 scenarios; activation out of scope  |

Each branch is stacked on the previous; merging in order is required. The execution register in `EXECUTION-REGISTER.md` carries the per-workstream evidence rows.

## 3. Combined migration and provisioning requirements

- **73 migrations** replay cleanly in order on a fresh database across the union of dev, #162, #174 to #178 — zero failures, zero filename collisions, zero numbering conflicts.
- **65 RLS policy files** apply cleanly in the ordered phase including the release additions: 100 physical inventory evidence, 101 order event delivery, 102 merchant notification channels, 103 confirmation policy.
- Provisioning order per environment: prisma migrate deploy → ordered RLS phase → ops RBAC catalogs (platform-staff-roles.sql, tenant-staff-roles.sql, order-event-operations provisioning). The DIGA runbook already encodes this shape; P03 updated it for the operations catalog.
- Local migration bookkeeping drift caused by manual application during development was repaired through the canonical `prisma migrate resolve` path; deployments using the standard migrate-deploy flow never encounter it.

## 4. Regression evidence summary

- **Integrated full API suite** (all release branches combined, final stack): results in section 8.
- **Merchant dashboard suite**: results in section 8.
- **Browser evidence**: notification center lifecycle 2/2 (P04), visual consistency matrix 24/24 across Chromium and WebKit (P06), phone widths 320 through 1440 with zero horizontal overflow.
- **Multi-instance worker behavior**: exactly-once under competing SKIP LOCKED claims, lease-expiry recovery, stale-token fencing, restart recovery, duplicate suppression, graceful shutdown drain — all covered by the dedicated multi-instance and scheduler suites.
- **Notification latency**: median 1044ms, max 1063ms from transaction commit to merchant inbox availability including production-cadence scheduler polling — inside the 5 second pilot goal.
- **Cross-tenant isolation**: enforced at the database under the restricted role in e2e evidence, not merely at the service layer.

## 5. Honest limitations the pilot must know

1. **Shadow confirmation never acts.** Automatic order confirmation does not exist; `enforced` mode fails loudly at boot by design. Shadow decision evidence is SQL-readable measurement for the enforcement milestone.
2. **Terms capture gap is measured, not solved.** Checkout captures no accepted-terms snapshot; every shadow decision records `terms_not_snapshotted`. Enforcement requires the capture milestone first.
3. **SMS is a controlled test adapter.** The fake provider records sends transactionally; no real SMS provider integration exists. Push delivery is real web-push protocol but push acceptance is not device delivery and neither is merchant action — the operational truth model is explicit in the architecture.
4. **Payment truthfulness.** Release 1 checkout is COD-only; prepayment confirmation eligibility is input-tested but has no live payment-callback integration to measure.
5. **Tenant logos do not exist.** The brand slot renders initials; upload requires a media pipeline decision.
6. **CI/CD automation is a design with POC evidence, not an active system.** Activation requires operator decisions enumerated in the design doc.

## 6. Known issues carried for post-release triage

- **Intermittent fulfillment-delivery e2e 401** (first observed before P03, no causal path in any release diff): investigation results in section 8. This failure has never reproduced deterministically; it is preserved as a triage item, not silently dropped.

## 7. Operational readiness checklist for the pilot

- [ ] Merge PRs in order #162 → #174 → #175 → #176 → #177 → #178 (and #179 when deployment automation is approved as a direction)
- [ ] Apply migrations + RLS + ops provisioning per the runbook sequence on the target environment
- [ ] Provision tenant RBAC taxonomy and order-event operations roles
- [ ] Configure VAPID keys for web push per environment (never committed)
- [ ] Decide worker enablement (`ORDER_EVENT_DELIVERY_WORKER_ENABLED=true`) per deployment
- [ ] Optionally enable `ORDER_CONFIRMATION_POLICY_MODE=shadow` for measurement; default off changes nothing
- [ ] Review opening-hours defaults (Africa/Addis_Ababa) with pilot merchants
- [ ] SMS fallback stays disabled until a real provider decision exists

## 8. Integrated verification results

All run against the final stacked tree containing every Release 1 change together (P02 through P06 plus audit and readiness documentation), not individual branches:

| Verification                                | Result                                                             |
| ------------------------------------------- | ------------------------------------------------------------------ |
| Full API suite, `--skip-nx-cache`           | **122 files, 1063/1063 tests passed, exit 0**                      |
| Merchant dashboard suite, `--skip-nx-cache` | **37 files, 213/213 tests passed, exit 0**                         |
| Typecheck + build                           | api, merchant-dashboard, contracts, db, ui: 12 tasks green, exit 0 |
| Environment parity check                    | passed                                                             |
| Diff whitespace check                       | clean                                                              |
| Combined fresh-database migration replay    | 73/73 migrations, 65/65 RLS files across the full PR union         |
| Intermittent 401 investigation              | see below                                                          |

### Intermittent fulfillment 401 — integration investigation outcome

The failure first appeared once in a pre-P03 full-suite run and never again. Integration-phase investigation on the final tree: four consecutive isolated fulfillment-delivery runs all passed (11/11 each). Cumulative evidence across the program: two full-suite green runs, five isolated green runs, and now four more — zero reproductions since the single original sighting. No code in any Release 1 diff can produce a 401 in that path (no auth, session, token, or guard changes). Conclusion: nondeterministic pre-existing flake, most plausibly parallel-suite timing interference in the shared test database era before the scheduler test-boot guards existed. The P04-era guard (schedulers never activate in test boots) eliminates the most plausible interference mechanism. The failure remains documented here for post-release triage if it ever recurs — with the explicit instruction that a recurrence must be investigated as a security-relevant event rather than retried away.
