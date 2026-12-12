# Catalog Surface Reconciliation — Handoff Brief

**Status**: not started. Everything below is verified discovery, not speculation.
**Direction (user decision, non-negotiable)**: the frontend adheres to the existing
`/catalog` backend. The backend is canonical; do not reshape it to fit the
tenant-catalog contracts built in the first pass.

---

## 1. The canonical backend (already built, phase-02)

`apps/api/src/http/controllers/catalog.controller.ts` (module: `apps/api/src/catalog/catalog.module.ts`,
wired in `app.module.ts` as `CatalogModule`):

| Endpoint                                                               | Purpose                                      |
| ---------------------------------------------------------------------- | -------------------------------------------- |
| `POST /catalog/products`                                               | create product (slug client-supplied)        |
| `PATCH /catalog/products/:productId`                                   | update name/slug/description/status          |
| `GET /catalog/products`                                                | list with filters (status, taxonomy, search) |
| `GET /catalog/products/:productId`                                     | detail                                       |
| `POST /catalog/products/:productId/publish`                            | explicit publication                         |
| `POST /catalog/variants` / `PATCH /catalog/variants/:id` / `GET`       | variant CRUD                                 |
| `GET /catalog/products/:productId/variants`                            | variants per product                         |
| `POST /catalog/taxonomies` / `PATCH` / `GET` / list                    | hierarchical category trees                  |
| `POST /catalog/products/:id/classifications` / `DELETE` / `GET` / bulk | product↔taxonomy assignment                  |
| soft/hard delete endpoints for taxonomies and variants                 | lifecycle                                    |

Contracts: `packages/contracts/src/catalog/` — entities, product-mutation,
catalog-listing, taxonomy-mutation, classification-assignment, pricing.

Service layer: `apps/api/src/catalog/catalog.service.ts` + `catalog.repository.ts`.

## 2. Known gaps in the canonical backend

1. **Pre-RBAC**: guarded only by `OptionalAuthGuard`. No `@RequiresPermission`,
   no `ScopesGuard`. Must be retrofitted with the same pattern as tenant-staff:
   `@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)`, `@Scopes('tenant')`,
   `@RequiresPermission('view:catalog')` on reads, `'act:catalog'` on mutations.
   Verify how public storefront reads are expected to coexist (the storefront
   consumes public reads — check `f706dcd feat(api): wire public catalog reads`
   before tightening; public read paths may need a separate controller or the
   optional-auth posture preserved for GET endpoints while mutations harden).
2. **Tenant isolation path unverified**: it uses `@CurrentRequest() ctx` with
   `ctx.tenantId` rather than the ALS-bound auth context. Verify against the
   RLS/ALS architecture (see AGENTS.md notes on lazy PrismaPromises and
   `AuthContextManager.withContext`) before trusting it.
3. **No audit receipts**: mutations do not write governance/audit rows beyond
   product status history; the tenant-dashboard governance posture (mandatory
   reason, audit + correlation references in responses) must be layered on.
4. **Brand/OEM/fitment**: still not first-class columns anywhere. Taxonomies +
   variant attributes are the existing extension points. Whether part numbers
   become first-class is a domain decision — check Domain G/H blueprints and
   phase-02 docs before inventing fields.

## 3. The duplicate surface to retire (built this session, feat/phase-11-merchant-dashboard)

`apps/api/src/modules/tenant-catalog/` — overlaps the canonical backend:

- **Retire/migrate**: `GET/POST/PATCH /tenant/catalog/products*` list, detail,
  create, update — duplicates of canonical endpoints. The frontend must be
  re-pointed at `/catalog/*` and these endpoints removed or reduced to thin
  adapters during migration.
- **Keep (unique, verified)**: everything under media —
  `tenant-catalog/media/` (storage abstraction, `tenant-media.service.ts`,
  both controllers), the media contracts in
  `packages/contracts/src/tenant/media.ts`, tables `media_assets`/`product_media`
  (migration `20261201150000_product_media`), RLS files `075`/`076`.
  Decide whether media endpoints move under `/catalog/products/:id/media`
  for surface coherence — they are independent of the duplicated CRUD.
- **Keep**: `tenant-dashboard` aggregation module (unrelated, verified).

The `tenant-catalog` create endpoint has two features the canonical one lacks:
server-side slug derivation + SKU uniqueness precheck, and initial-variant
creation in one transaction. Port those into the canonical service rather
than keeping the duplicate alive.

## 4. Contract reconciliation notes

- Canonical variant contract uses major-unit `price`/`quantity` fields;
  the first-pass tenant contract exposed the interim `attributes.price/stock`
  shape. Adopt the canonical contract in the frontend.
- Canonical product creation takes client-supplied slug; the first-pass UI
  never asked for one. Form needs a slug field (or server derivation ported in).
- Existing `Variant.images` TODO in contracts is now answered by
  `product_media` — wire detail responses to include media.

## 5. Frontend state to migrate

`apps/merchant-dashboard`:

- `app/lib/catalog/` — re-point at `/catalog/*` contracts; media.ts stays mostly intact
- `app/routes/products.tsx`, `product-detail.tsx` — adapt to canonical shapes
- `app/components/catalog/` — media section is good; table may need column
  adjustments to canonical contract
- New surfaces needed after migration: taxonomy management (do taxonomies
  belong in the merchant UI or are they platform-governed? check
  `isPlatformOwned` semantics first), classification assignment on product
  detail, variant creation UI

## 6. Environment / verification cheatsheet

- Infra: `colima start` then `docker compose up -d` (postgres, redis, elastic);
  data lives in the default colima VM, dev DB `spareparts_dev` on :5434
- API: `npx nx run @spareparts/api:dev` (:3000); dashboard (:3002)
- Owner: `owner-1796129678@merchant-a.test` / `TenantOwner123!`
- Ops (no act:catalog): `ops-1796129679@merchant-a.test` / `TenantOps123!`
- Session tokens live in `sessionStorage` keys `pa.accessToken`/`pa.refreshToken`
- Verification creds file: `/tmp/tenant-verify.json` (may not survive reboot)
- Rate limiter: repeated programmatic logins trigger 429s — pace verification
- API test suite: `npx nx run @spareparts/api:test -- --run <paths>`; full suite
  was 468/468 before the catalog/media work — rerun after reconciliation

## 7. Process reminders (from user feedback this session)

- Read the task file and check backend reality before writing any code
- Platform-admin is the UI/UX quality reference; never improvise patterns
- Check git history before assuming something doesn't exist (the theme and
  the catalog backend were both already-built things that got missed)
- No ad-hoc copy/patch; follow the documented sequence
