# Architecture document index — commercial transaction surface

Index of existing blueprints, decision records, implementation plans and
operational documentation relevant to the next engineering program.
Classification legend:

- **authoritative** — describes the system as implemented and governs
  current behavior
- **authoritative-forward** — normative architecture the implementation
  follows or is converging toward; deviations are defects, not license
- **aspirational** — normative architecture for capability that does not
  exist yet; nothing in the code is bound by it today
- **historical** — accurate at writing time; superseded by later work or
  evidence

## Blueprints (`docs/architecture/blueprints/`)

| Document | Domain | Classification | Note |
|---|---|---|---|
| 140-domain-n-cart-order-intent | cart/checkout | authoritative-forward | conversion, fingerprints, idempotency implemented per this model |
| 150-domain-o-order-lines-pricing-snapshots | pricing | authoritative-forward | decimal snapshots + VAT metadata implemented |
| 160-domain-p-order-transitions-governance | orders | authoritative-forward | transition audit + outbox implemented |
| 170-domain-q-payment-core-model | payments | authoritative-forward | pre-settlement vs settlement state semantics; **settlement itself undefined here** — states are modeled, settlement execution is not |
| 180-domain-r-payment-authority-escrow | escrow | authoritative-forward | implemented as fund control only, per the doc's own boundary |
| 190-domain-s-payment-order-failure | payment failure | authoritative | failure terminality implemented and e2e-verified |
| 120-domain-l-inventory-availability-reservation | reservations | authoritative | atomic reservation model implemented |
| 110-domain-k-inventory-core-model / 130-domain-m-inventory-governance | inventory | authoritative | includes physical-sale/count model from the pilot release |
| 350-domain-ai-fulfillment-core-model | fulfillment | authoritative-forward | implemented incl. pickup consumption semantics |
| 360-domain-aj-shipment-logistics-model | delivery | authoritative-forward | shipments/tracking implemented; third-party-carrier depth is thinner than the model |
| 370-domain-ak-delivery-tracking-governance | delivery evidence | authoritative-forward | delivery + buyer receipt confirmation implemented |
| **380-domain-al-returns-refunds-model** | returns/refunds | **aspirational** | defines customer returns after completed fulfillment and refund authority; implementation has only failed-shipment returns and no refunds at all |
| 390-domain-am-customer-notification-governance | notifications | authoritative-forward | channels implemented; SMS/push real-provider delivery unproven |
| 400-domain-an-v2-v3-evolution-roadmap-governance | roadmap | aspirational (for v2/v3 scope) | contains evolution guidance, not current commitments |
| 410-domain-ao-vehicle-fitment-compatibility | fitment | authoritative-forward | fitment implemented |
| lemekina-blueprint-v1.0 | merchant pilot brief | historical-authoritative | the executed pilot mandate (P01–P07); most of it is now implemented behavior |
| REPO_STRUCTURE / TECH_STACK | platform | authoritative | structural reference |

**No blueprint exists for settlement execution, commissions, dispute
management, or fraud.** Those domains have no normative architecture yet —
a decision-required gap for the next program, not just missing code.

## Architecture decision/structure documents (`docs/architecture/`)

| Document | Classification | Relevance |
|---|---|---|
| order-event-delivery.md | authoritative | outbox fan-out worker (iteration-06 clock corrections apply) |
| confirmation-policy.md | authoritative-forward | shadow-mode policy; enforced mode not yet active |
| merchant-notification-channels.md | authoritative | inbox/push/SMS channel model |
| order-fulfillment-transition-proposal.md | historical | proposal document; the implemented transitions are the authority now |
| redis-reservations-boundary.md / redis-scope.md | authoritative | Redis is coordination/cache, never system of record |
| tenant-rbac.md / staff-identity-and-access.md | authoritative | permission model incl. COD mention and support-assist matrix |
| security.md / observability-boundaries.md | authoritative | cross-cutting |
| api-surface-classification.md | authoritative | endpoint classification scheme |
| contracts.md / data.md / environment.md / development.md / overview.md / cache-guidelines.md | authoritative | platform foundations |

## Implementation completion records (`docs/implementation/`)

| Document | Classification | Relevance |
|---|---|---|
| phase-06-payment-attempts-completion.md | historical (accurate) | payment attempt lifecycle |
| phase-06-payment-sessions-escrow-completion.md | historical (accurate) | sessions, splits, escrow |
| phase-06-payment-provider-adapters-completion.md | **authoritative evidence** | Chapa state; "no live smoke"; compromised-credential rotation note |
| phase-06-payment-telebirr-provider-completion.md | **authoritative evidence** | Telebirr connectivity smoke; open items list |
| phase-06-payment-reconciliation-completion.md | historical (accurate) | reconciliation design |
| phase-06-payment-operations-hardening-completion.md | historical (accurate) | webhook/inbox hardening |
| phase-07-fulfillment-confirmation-escrow-completion.md | historical (accurate) | receipt-triggered escrow release |
| phase-07-fulfillment-delivery-completion.md | historical (accurate) | delivery evidence model |
| payment-public-url-and-reconciliation-todo.md | authoritative | open payment operational work |
| functional-readiness-inventory.md | authoritative (iteration-06) | 22-domain status matrix |
| BLUEPRINT-TO-PHASE-MAPPING.md + tasks/ARCHITECTURE-COVERAGE.md | authoritative | blueprint↔implementation traceability |
| tasks/phase-18-merchant-pilot-release-1/* | authoritative | pilot scope incl. P05 confirmation policy, P07 release readiness (COD-only statement) |

## Deployment and operational documents

| Document | Classification | Relevance |
|---|---|---|
| docs/deployment/release-1-publication-evidence.md | authoritative evidence | release candidate at e28f5c4; manual-approval path; not a production deployment |
| docs/deployment/pull-based-implementation-evidence.md / pull-based-poc-evidence.md | authoritative evidence | deployment machinery |
| docs/deployment/web-push-notifications.md | authoritative | VAPID ops + real-device checklist (unexecuted) |
| deploy/DIGA-RUNBOOK.md / DIGA-DEPLOY-INSTALL.md | authoritative | production deployment machinery (untouched per constraints) |
| deploy/STAGING-SETUP.md / STAGING-ACCEPTANCE-DEFECTS.md | authoritative evidence | staging lab posture; acceptance at fa7a692 with payments disabled; defect register (some IN REVIEW at writing) |
| docs/engineering/api-test-determinism-hardening.md | authoritative | test determinism program incl. run ledger and storage-404 follow-up |

## Documents superseded or narrowed

- `order-fulfillment-transition-proposal.md` — superseded by the
  implemented transition/fulfillment behavior; read for rationale only.
- Pre-P07 status reports in `docs/implementation/tasks/**` individual task
  files — historical evidence of their own phase; the completion records
  and current code supersede any behavioral claims.
- Iteration design-system documents (02–05) — superseded by
  `docs/design-system/v1-merchant-design-system.md` for design authority,
  preserved as process evidence.

## Practical note for the reviewer

The blueprint series is written in normative "authoritative" language even
where the capability does not exist (380-domain-al is the sharpest case).
Always read blueprints against the capability matrix (document 02):
blueprint authority means *design authority*, not *implementation truth*.
