# Integrated release manifest — reconciliation

Generated against `origin/dev` at `77d1740` (integration readiness candidate).
Published release: `18b0e4a2f9993318e554adf7ff713915a55712f0` (deploy-images run 50727646135).

## 1. Version relationship

- Current `origin/dev` HEAD: `77d174072d5a22576fe6ed5110bf745ecc3aee22` (`Merge pull request #158`).
- The published release `18b0e4a` is a strict ancestor of dev: 115 commits ahead
  (24 PR merges + 67 non-merge commits, including branch-internal merges).
- No divergence: dev is a linear superset of the published release.

## 2. Merged PRs absent from the published release

| PR | Branch | Content |
|----|--------|---------|
| #148 | feat/merchant-fulfillment-ui | Server-authoritative checkout quote + fingerprint, per-line fulfillment composition, merchant fulfillment lifecycle UI + Chromium spec |
| #147 | fix/checkout-financial-authority | Financial authority merge-resolution formatting and final consolidation |
| #149 | fix/rls-transaction-atomicity | Interactive `$transaction` atomicity under the RLS extension (ACC-013) |
| #150 | ops/order-total-items-recovery | `ops/recover-order-total-items.sql` reviewed recovery procedure (ACC-003 legacy data) |
| #153 | fix/test-provision-reference-data | `ops/reference-data.sql` canonical provisioning (ACC-015 fixture race) |
| #152 | feat/inventory-dispatch-outflow | ACC-005 dispatch-time consumption (see §6) |
| #151 | fix/batch-transaction-atomicity | Batch `$transaction` call sites converted to interactive form |
| #144 | feat/postgres-search-observability | ACC-006 provider-aware search observability, honest lifecycle rejection |
| #145/#146 | docs | Automotive catalog proposal; release integration plan |
| #137 | fix/media-storage-infrastructure | Media storage ownership, provider selection, preflight/readiness |
| #139 | fix/compliance-upload-ux-recovery | Honest recoverable compliance upload lifecycle + dedupe migration |
| #140 | fix/inventory-availability-consistency | Inventory-authoritative availability projection + opening stock |
| #142 | fix/production-media-acceptance-harness | Chromium production media privacy harness |
| #154 | ops/defects-atomicity-fixture-race | Register: ACC-013 resolved, ACC-014 renumber, ACC-015 recorded |
| #155 | ops/format-upload-ux-files | Formatting fix on dev |
| #141 | feat/platform-reference-management | Vehicle reference + shared category governance (Domain I/AO) |
| #156 | ops/rls-097-variant-availability | RLS 096 collision → 097 |
| #143 | fix/order-total-items | `totalItems` ordered-units semantics + `lineCount` surface (ACC-003) |
| #131 | docs | CI disabled-payment release verification proposal |
| #132 | feat/storefront-runtime-workdir | Storefront production image serves assets from app working dir |
| #133 | fix/admin-merchant-favicons | LeMekina favicons |
| #134 | fix/platform-iam-provisioning | Self-contained fail-closed platform role provisioning + 24-test regression spec |
| #158 | fix/e2e-manifest-and-quote-fingerprint | Playwright project names in release-suites.json; merchant spec quote fixture |
| #125/#127 | dependabot | minimatch 11.0.5→11.0.8, cross-spawn 7.0.6→7.1.2 |

## 3. PR #148 and #152 inclusion in the published release

- **#148 (9754f52): NOT in the published release.** The published release predates the
  server-authoritative quote/fingerprint flow. Checkout in `18b0e4a` uses the older
  VAT/quote path without fingerprint enforcement.
- **#152 (ad4243f): NOT in the published release.** See §6.

## 4. Support authorization hardening and RLS aggregation corrections

- **Present in the published release.** `staff-admin.service.ts` at `18b0e4a`
  already contains the actor-target matrix (`evaluateAssistTargetInTx`) and
  step-up requirements (`stepUpPassword`/`stepUpMfaCode`), and
  `rls-aggregation-context.e2e.spec.ts` is an ancestor of `18b0e4a`.

## 5. Inventory consumption behavior per version

| Stage | Published `18b0e4a` | Integrated `77d1740` |
|-------|---------------------|----------------------|
| Checkout | Reservation movement (reserved↑) | Same |
| Fulfillment creation / preparation | Reserved → allocated conversion | Same |
| Carrier dispatch (`handed_to_carrier`) | No stock mutation | **Quantity-precise consumption**: on_hand↓, allocated↓, allocation `consumed_at`/`consumed_quantity` recorded |
| Shipment failure after handoff | n/a (no consumption to reverse) | **Compensating increase** restores on_hand and unconsumed allocation remainder |
| Reshipment | n/a | Re-consumes allocation again |
| Pickup fulfillment | Consumed at completion | Unchanged (collection is custody transfer) |
| Carrier fulfillment completion | Consumed at completion (the only consumption point) | No stock mutation; completion **rejected** until all goods dispatched |
| Cancellation | Releases reserved/allocated | Reversal nets out already-consumed quantities |

## 6. ACC numbering reconciliation (deploy/STAGING-ACCEPTANCE-DEFECTS.md)

- **ACC-013** — Interactive transactions non-atomic under the RLS extension — RESOLVED (#149, #151).
- **ACC-014** — COD collection recording surface absent — OPEN, needs product design
  (renumbered from a duplicate ACC-013 heading; superseded by the COD workstream now underway).
- **ACC-015** — E2E cross-spec fixture-ordering race — RESOLVED (#153).

## 7. Canonical counts for the integrated candidate

- Prisma migrations: **63** (3 new vs published: `20261210120000_compliance_pending_upload_dedupe`,
  `20261220180000_inventory_opening_reason_code`, `20261221120000_inventory_allocation_consumed_quantity`).
- Ordered RLS files: **57** (2 new: `096-compliance-upload-reaper-policies.sql`,
  `097-variant-availability-projection.sql`).
- Platform permission catalog: **24** codes; canonical grants: **73** across five roles
  (verified by `platform-iam-provisioning.e2e.spec.ts`).
- Ops provisioning files: `platform-staff-roles.sql` (fail-closed rewrite),
  `tenant-staff-roles.sql`, `reference-data.sql` (new, idempotent),
  `recover-order-total-items.sql` (recovery-only, operator-gated).

## 8. Readiness evidence

`tooling/release-readiness.mjs` verdict GO on dev @ `77d1740`
(docs/release/readiness-*.md): api 938/938, packages, ui-apps, and
storefront/merchant/admin Playwright projects green; Domain AF no-go
conditions clear or attested. Superseded by the next release candidate
after the COD, upload, and reliability workstreams land.
