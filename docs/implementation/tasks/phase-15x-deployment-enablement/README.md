# Phase 15.x — Deployment Enablement

This phase operationalizes the approved pre-deployment assessment
(`docs/assessment/pre-deployment-assessment.md`) into a deployable,
measurable, reproducible infrastructure baseline.

Primary inputs:

- `docs/assessment/pre-deployment-assessment.md` (approved technical reference)
- Domain AF — Release Readiness & Launch Governance (feature availability states)
- Domain AE — Observability, Operations & Environment Isolation

## Principles (authoritative)

- Design for scale, deploy for actual demand.
- Elasticsearch remains fully implemented and operationally optional.
- Redis and its correctness guarantees are retained in all profiles.
- No speculative optimization; measured evidence only.
- RLS, tenant isolation, payment idempotency and financial governance are never weakened.

## MVP-complete (definition for this phase)

- Production images build reproducibly for linux/amd64.
- Lean profile (PostgreSQL search, no Elasticsearch) starts and operates.
- Full profile (Elasticsearch enabled) starts and operates.
- Both search providers pass contract and correctness tests.
- Static dashboards operate correctly through the reverse proxy.
- Deployment, restart, backup and restoration procedures are reproducible.
- Benchmark evidence supports a defensible infrastructure recommendation.

## Sub-phase numbering convention

Sub-phases are numbered 15.1 through 15.6. Task files use IDs of the form
`DEP151-###` (sub-phase 15.1) through `DEP156-###` (sub-phase 15.6).
