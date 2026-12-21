# Consolidated release integration plan (preparation document, not a release trigger)

**Status:** preparation only. This document does not trigger the release
workflow, does not authorize deployment, and does not modify production. It
reviews compatibility across all pending pull requests, migrations, RLS
files, canonical IAM provisioning, deployment files, and runtime contracts,
and documents the required ordering, verification, and rollback strategy for
the consolidated release planned after the first end-to-end customer order
completes on staging acceptance.

Prepared against `dev` at `269ca023` and the branch heads as of 2026-12-21.

## 1. Pull request inventory and integration metadata

### Implementation branches (this engagement)

| PR   | Branch                                  | Images affected                         | Migrations                                      | RLS files                                 | Ops/IAM                                                    | Deployment files                                                                                      |
| ---- | --------------------------------------- | --------------------------------------- | ----------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| #137 | fix/media-storage-infrastructure        | api                                     | none                                            | none                                      | none                                                       | apps/api/Dockerfile, deploy/api.env.example, deploy/docker-compose.deploy.yml, deploy/DIGA-RUNBOOK.md |
| #138 | docs-staging-acceptance-defect-register | none                                    | none                                            | none                                      | none                                                       | none (register only)                                                                                  |
| #139 | fix/compliance-upload-ux-recovery       | api, merchant-dashboard, platform-admin | 20261210120000_compliance_pending_upload_dedupe | 095-compliance-upload-reaper-policies.sql | none                                                       | none                                                                                                  |
| #140 | fix/inventory-availability-consistency  | api, merchant-dashboard, storefront     | 20261220180000_inventory_opening_reason_code    | 096-variant-availability-projection.sql   | none                                                       | none                                                                                                  |
| #141 | feat/platform-reference-management      | api, platform-admin, merchant-dashboard | none                                            | none                                      | platform-staff-roles.sql (adds view/act:catalog-reference) | none                                                                                                  |
| #144 | feat/postgres-search-observability      | api, platform-admin                     | none                                            | none                                      | none                                                       | none                                                                                                  |
| #145 | docs-automotive-catalog-architecture    | none                                    | none                                            | none                                      | none                                                       | none (design proposal only)                                                                           |

### Pre-existing open pull requests in scope of the consolidated release

| PR               | Branch                                  | Integration relevance                                                                                                                                                                                     |
| ---------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #134             | fix/platform-iam-provisioning           | Modifies the same canonical file (`platform-staff-roles.sql`) as #141. Not a conflict — the branches add disjoint rows — but both must land before provisioning is rerun, or provisioning must run twice. |
| #132             | feat/storefront-runtime-workdir         | storefront image build fix; independent.                                                                                                                                                                  |
| #133             | fix/admin-merchant-favicons             | static assets only; independent.                                                                                                                                                                          |
| #142             | fix/production-media-acceptance-harness | Playwright e2e only; no runtime effect.                                                                                                                                                                   |
| #143             | fix/order-total-items                   | api order response semantics; independent of this engagement's files.                                                                                                                                     |
| #131             | feat/dep157-ci-disabled-verification    | docs only.                                                                                                                                                                                                |
| #126, #125, #127 | dev, dependabot                         | outside this plan.                                                                                                                                                                                        |
| (no PR)          | fix/staging-acceptance-order-lifecycle  | LOCAL unpushed branch carrying migration 20261220220000 plus order-lifecycle acceptance work; must enter this plan before the consolidated release — see the drift caveat in section 3.2.                 |

## 2. Merge compatibility evidence

Measured with `git merge-tree --write-tree` against dev at 269ca023:

- Every implementation branch (#137, #139, #140, #141, #144) merges cleanly
  into current dev individually.
- #137 + #139 merge cleanly with each other despite both touching
  `media-storage.ts` — the changes occupy disjoint regions (deployment
  preflight/ownership versus upload dedupe/overwrite protection).
- **#140 + #141 have exactly one real merge conflict:**
  `apps/api/src/catalog/catalog.module.ts` — both branches add provider and
  import wiring in the same region. Resolution is trivial (union of both
  import/provider sets) but must be performed deliberately, not by guessing:
  the inventory branch wires inventory lifecycle into the catalog module,
  the reference branch wires the catalog-reference module; both belong.
- The same pair touches `catalog.controller.ts`, `catalog.repository.ts`,
  and `product-detail.tsx` in different regions — git auto-merges them, but
  the semantic interaction must be verified by rerunning both regression
  suites after the merge, not trusted to git.
- #141 and #134 both edit `packages/db/ops/platform-staff-roles.sql` in
  disjoint sections. Whichever lands second will need a trivial rebase.

## 3. Required ordering

### 3.1 Merge ordering constraints

1. **#139 before or with #140** — no hard dependency, but both carry the
   only two pending migrations, and applying migrations in timestamp order
   on a fresh install requires both files present before the migration
   phase runs. Neither depends on the other's code.
2. **#141 after the platform-iam-provisioning decision** — if #134 merges
   first, #141 needs the trivial rebase noted above; if #141 merges first,
   #134 does. Either order is correct; skipping the rebase is not.
3. **#144 is independent** — no migrations, no RLS, contracts additive.
4. **#145 and #138 are documentation** and carry no runtime ordering.
5. **#140 and #141 relative order is free**, but whichever merges second
   must resolve the `catalog.module.ts` conflict and rerun the catalog,
   inventory-availability, and catalog-reference suites before merging.

### 3.2 Database ordering constraints (critical)

The deployment runbook applies RLS files in lexicographic order
(`packages/db/rls/[0-9]*.sql`). Current chain on dev ends at
`094-session-token-family-validation.sql` (the WS1 duplicate-number
conflict is already resolved: reaper renumbered to 095).

Required order, enforced by filename:

```
094-session-token-family-validation.sql        (on dev already)
095-compliance-upload-reaper-policies.sql      (#139)
096-variant-availability-projection.sql        (#140)
```

Migrations in timestamp order:

```
20261210120000_compliance_pending_upload_dedupe     (#139)
20261220180000_inventory_opening_reason_code        (#140)
```

**Drift caveat — parallel local branch discovered:** dev itself carries no
migration after `20261209130000`. However, a local unpushed branch
`fix/staging-acceptance-order-lifecycle` contains
`20261220220000_inventory_allocation_consumed_at`, whose timestamp sorts
AFTER the pending WS3 migration `20261220180000`. That branch is not yet a
PR and is outside this plan's inventory, but it is on a collision course:
whichever of the two migrations lands second creates a timestamp inversion
where fresh installs and upgraded environments apply the pair in opposite
orders. `prisma migrate deploy` tolerates this (pending migrations apply
regardless of relative timestamps), but migration-order-dependent bugs are
exactly the class that survives single-path verification — if both branches
are released, both orderings must be verified before the consolidated
release, and the consolidation merge should confirm the two migrations do
not interact (one adds a check-constraint value, the other an allocation
column, so interaction is unlikely but must be evidenced, not assumed).

### 3.3 Ops provisioning ordering

Canonical IAM files are additive and idempotent by design (`ON CONFLICT`).
After ALL of #134/#141 land, rerun `platform-staff-roles.sql` (and the
tenant file if it changed) through the privileged ops channel on the target
environment. Running it once after the final merge is sufficient; running
it between merges is harmless.

## 4. Fresh-install verification

On a scratch database and throwaway environment replica:

1. `prisma migrate deploy` — must apply cleanly including both new
   migrations in timestamp order.
2. RLS chain in lexicographic order — must apply without error; confirm
   `095` and `096` objects exist (reaper policies;
   `app.variant_sellable_availability` security-definer function).
3. Canonical IAM provisioning — `platform-staff-roles.sql` must apply
   self-contained (the #134 fix) and include the catalog-reference
   permissions (#141).
4. Smoke: platform staff sign-in, role-grant resolution for
   `act:catalog-reference` and `act:search-governance`, anonymous catalog
   read, tenant product creation with opening stock, availability
   projection visible to the tenant.
5. Media: preflight verification (`tooling/verify-media-storage.mjs`),
   upload-intent issuance, direct upload, confirmation, public serving —
   with the compose-managed volume ownership contract from #137.
6. Search: `/admin/search/index-status` reports `provider: postgres`;
   reindex is rejected 409; health labels `Search (PostgreSQL)`.

## 5. Existing-environment upgrade verification (DIGA path)

1. Apply only the pending migrations (deploy reports precisely which).
2. Apply only the pending RLS files — never rerun the whole chain blindly
   on an environment with data; confirm each file is idempotent or apply
   once in order.
3. Rerun canonical IAM provisioning — additive rows only.
4. **Preserve existing incomplete DIGA upload records** — the reaper
   grace/retention configuration must be confirmed before the cleanup
   worker is enabled in any environment with pre-existing incomplete rows
   (WS1 decision: no cleanup of current DIGA records now).
5. Regression spot-checks with real staging data: a legacy product whose
   `attributes.stock` hint exists must display honestly (untracked, not
   purchasable) rather than advertise phantom stock; opening stock
   initializes exactly once on new products; classification empty states
   distinguish no-categories from all-assigned.
6. Verify queue preservation: any rows in `search_projection_queue` remain
   untouched after the API restarts in PostgreSQL mode (scheduler disabled,
   drain refused).

## 6. Rollback strategy

Per-component, because a single global rollback is neither necessary nor
honest:

| Component                                               | Rollback                                                                                                                                                                         | Data impact                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| API image                                               | redeploy previous image                                                                                                                                                          | none — all migrations are additive-only |
| merchant-dashboard / storefront / platform-admin images | redeploy previous image pair with API if contracts are consumed strictly — contracts changes are additive, so old UIs tolerate new API, but new UIs must not run against old API | none                                    |
| 095/096 RLS objects                                     | additive policies/functions; removal required only if the feature itself is rolled back — drop the specific objects in reverse order                                             | none                                    |
| compliance dedupe partial unique index                  | drop index if #139 is rolled back; the index is partial and never blocks legitimate writes                                                                                       | none                                    |
| inventory `opening` reason code                         | additive check-constraint widening — rollback must NOT narrow the constraint while rows using `opening` exist; treat as non-rolled-back additive schema                          | rows remain valid                       |
| catalog-reference permissions                           | additive rows; leave in place even on rollback (unused grants are inert)                                                                                                         | none                                    |
| media storage deployment changes                        | compose/env revert; volume ownership contract is forward-compatible                                                                                                              | uploaded bytes untouched either way     |

Hard rule: no migration reversal is part of any rollback plan. Additive
schema stays; rollback is image-level.

## 7. Consolidated acceptance test sequence

Run serially (shared database) in this order before declaring the release
candidate verified:

1. `npx nx run-many -t typecheck,build` across affected projects.
2. API integration/e2e serially: catalog (44), inventory-availability (13),
   catalog-reference-admin (9), search-postgres (16), search (8),
   contract-conformance (6), catalog-media, payments-disabled.
3. UI suites: platform-admin, merchant-dashboard, storefront full suites.
4. Playwright production harness (media privacy, order lifecycle) against
   the release-candidate images, not dev servers.
5. The staging acceptance happy path itself, continuing from the current
   DIGA position — the consolidated release is gated on completing the
   first end-to-end customer order per the engagement directive.

**Test-infrastructure caveat recorded during WS2 verification:** orphaned
vitest worker processes from timed-out runs corrupt the shared test
database mid-run and produce misleading non-deterministic failures (403s,
empty result sets). Before diagnosing any integration failure, verify no
stray test processes are running. One pre-existing race remains known: in
combined multi-file vitest invocations, the projection scheduler in
ES-mode test apps can race reindex metadata operations (search.e2e flake);
run shared-database integration suites serially per project rules.

## 8. What this plan deliberately does not do

- Does not trigger `.github/workflows/deploy-images.yml` (push defaults to
  false; the workflow is not invoked at all here).
- Does not merge any PR, modify DIGA, change Cloudflare, or execute
  production database changes.
- Does not provision vehicle or category reference data — that remains
  gated on the separately reviewed acquisition strategy (WS4 artifact).
- Does not implement anything from the WS5 automotive catalog proposal —
  design review first.
