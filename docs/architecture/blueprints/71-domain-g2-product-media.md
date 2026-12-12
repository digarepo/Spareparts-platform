# Blueprint Domain G2 — Product Media Model

**(Authoritative Source of Truth — Implemented v1)**

---

## 1. Purpose and Authority

This blueprint defines how **media assets** (images and videos) attach to the
product catalog. It extends Domain G without weakening it: a Product remains a
semantic offering; media is presentation evidence _about_ the product, never
part of its identity.

This document is written **before** implementation per the project's documented
sequence. Nothing in this file exists yet in code, schema, or infrastructure.

---

## 2. Core Concepts

### 2.1 What a Media Asset Is

A **Media Asset** is a **tenant-owned binary artifact** (image or video) with:

- exactly one owning tenant (immutable, like Product ownership)
- a stored binary object in object storage
- metadata: kind (`image` | `video`), content type, byte size, dimensions or
  duration where knowable, alt text for accessibility
- a lifecycle: `pending_upload` → `active` → (soft) `deleted`

A media asset on its own is **not** product content. It becomes meaningful only
through association.

### 2.2 What a Product Media Association Is

A **Product Media** row links one media asset to one product (or to one
variant — see §3) with:

- `position` — display ordering within the product
- `isPrimary` semantics derived from position (position 0 is primary; no
  separate flag that can disagree with ordering)
- optional `altText` override per association (the asset carries a default)

Associations are tenant-scoped by construction through the product.

### 2.3 What Media Is NOT

- Media is not inventory, pricing, or fulfillment evidence.
- Media is not shared across tenants — no cross-tenant asset libraries.
- Media is not editable in place: replacing a visual means uploading a new
  asset and re-pointing the association. Binary objects are immutable.

---

## 3. Attachment Level: Product vs Variant

Industry reference (Amazon, Shopify): images attach primarily to the **product**;
variant-specific imagery exists when variants differ visually (color, size).

Spare parts reality: most parts catalog products have exactly one variant, and
visuals almost always describe the product itself.

**Decision**: media associates at the **product level** only in v1.
`product_media.productId` is required; a nullable `variantId` column is included
in the schema now (cheap) but remains unused and unexposed until a verified
multi-variant visual need exists. This avoids building variant-media UI
prematurely while keeping the schema forward-compatible.

---

## 4. Storage Architecture

### 4.1 Object Storage

Binary objects do **not** live in Postgres. They live in object storage:

- **Production intent**: S3-compatible object storage (the deployment
  environment determines the provider; the application depends only on the
  S3 API surface).
- **Local development**: a MinIO container joins the compose stack, or a
  filesystem-backed local adapter behind the same interface. The application
  never knows the difference.

Object keys are opaque and unguessable:
`tenant/<tenantId>/<assetId>/<original-safe-name>`. Keys are never constructed
from user input alone.

### 4.2 Upload Flow (industry-standard presigned pattern)

1. Client requests upload intent: `POST /tenant/catalog/media/upload-intents`
   with file metadata (kind, content type, byte size).
2. Server validates (allowed types, size caps, tenant quota) and returns a
   **short-lived presigned PUT URL** plus the asset id in `pending_upload`.
3. Client uploads **directly to object storage**. Binary data never passes
   through the API — this keeps the API cheap and uploads resumable.
4. Client confirms completion: `POST /tenant/catalog/media/:id/complete`.
   Server verifies the object exists with the declared size/type (HEAD object)
   and transitions the asset to `active`.
5. Assets stuck in `pending_upload` beyond 24h are reaped by a maintenance
   job (deferred operations concern; noted here for completeness).

### 4.3 Why not base64-in-JSON or multipart-through-API

Both force binary data through the API process: memory pressure, request-size
limits, no resumability, and cost. Every major commerce platform uses direct
to storage uploads. No exceptions for "small" images — one mechanism only.

### 4.4 Serving / Delivery

- Assets are served through **signed or public-read URLs** depending on
  product visibility. Since published products are public in the storefront,
  media for active products is public-read; the bucket policy — not the
  application — is the authority on object visibility.
- Thumbnails/responsive derivatives: v1 serves the original with
  width-constrained rendering. A derivative pipeline (image resizing) is
  explicitly deferred and documented as follow-up scope — it requires a
  worker and is not needed for correctness.
- Videos are served as-is (progressive MP4). Transcoding/streaming (HLS) is
  deferred follow-up scope; v1 constrains upload size and duration instead.

---

## 5. Constraints and Validation

| Concern            | v1 limit                                | Rationale                       |
| ------------------ | --------------------------------------- | ------------------------------- |
| Image types        | `image/jpeg`, `image/png`, `image/webp` | universal decode support        |
| Image max size     | 10 MB                                   | generous for source photos      |
| Video types        | `video/mp4`                             | single progressive format       |
| Video max size     | 100 MB                                  | bounded without transcoding     |
| Video max duration | 120 s (advisory)                        | short product clips only        |
| Images per product | 10                                      | matches Amazon/Shopify practice |
| Videos per product | 2                                       | video is supplementary          |
| Alt text           | required for images at confirm time     | accessibility is not optional   |

Validation happens twice: at intent time (declared metadata) and at confirm
time (verified against the actual object). Clients cannot lie their way to
oversized or mislabeled objects.

---

## 6. Data Model (planned)

```
media_assets
  id            ulid pk
  tenant_id     text not null
  kind          text not null         -- 'image' | 'video'
  status        text not null         -- 'pending_upload' | 'active' | 'deleted'
  content_type  text not null
  byte_size     bigint not null
  object_key    text not null unique
  alt_text      text
  width_px      int                   -- images, filled at confirm when parseable
  height_px     int
  duration_ms   int                   -- videos, best effort
  created_by    text not null         -- account id
  created_at / updated_at / deleted_at

product_media
  id            ulid pk
  tenant_id     text not null
  product_id    text not null references products on delete cascade
  media_asset_id text not null references media_assets
  variant_id    text null             -- reserved, unused in v1 (see §3)
  position      int not null
  alt_text      text null             -- per-association override
  created_at / updated_at
  unique (product_id, media_asset_id)
  unique (product_id, position)       -- ordering is unambiguous
```

RLS: tenant-isolated exactly like products. Cross-tenant ids fail closed as
not found, never as permission errors.

---

## 7. API Surface (planned)

| Endpoint                                             | Permission     | Purpose                                    |
| ---------------------------------------------------- | -------------- | ------------------------------------------ |
| `POST /tenant/catalog/media/upload-intents`          | `act:catalog`  | declare upload, receive presigned URL      |
| `POST /tenant/catalog/media/:id/complete`            | `act:catalog`  | verify + activate                          |
| `GET /tenant/catalog/products/:id/media`             | `view:catalog` | ordered media list                         |
| `POST /tenant/catalog/products/:id/media`            | `act:catalog`  | attach asset with position                 |
| `PATCH /tenant/catalog/products/:id/media/:mediaId`  | `act:catalog`  | reorder / alt text                         |
| `DELETE /tenant/catalog/products/:id/media/:mediaId` | `act:catalog`  | detach (asset retained until unreferenced) |

All mutations are governed: mandatory reason, audit correlation references,
suppressed in degraded mode — the same posture as other catalog mutations.

The product detail response embeds the ordered media list so the detail page
does not need a second round trip for the common case.

---

## 8. Deletion Semantics

- Detaching removes the association, never the binary.
- An asset with zero remaining associations becomes eligible for deletion;
  deletion is soft (`status = deleted`, `deleted_at` set) with object-storage
  cleanup as a deferred maintenance operation.
- Media of deleted/inactive products is retained; hiding is a visibility
  concern handled by the storefront read path, not by asset deletion.

---

## 9. Explicitly Deferred (do not build in v1)

- Image derivative/resize pipeline (worker-dependent)
- Video transcoding and HLS streaming
- Variant-level media attachment UI
- Tenant storage quotas and billing
- Drag-and-drop multi-upload batching polish (single-file flow first, correct
  before clever)
- AI-generated alt text assistance

---

## 10. Implementation Sequence

1. Schema migration + RLS policies (both tables, ordered RLS phase file)
2. Storage adapter abstraction + MinIO/local dev wiring
3. Upload intent/confirm endpoints with verification
4. Association endpoints + product detail embedding
5. Merchant UI: media section on product detail (upload, reorder, alt text,
   remove) following the same card/section standard as the rest of the page
6. Storefront read-path consumption (separate storefront task, not phase 11)

---

## 11. As-Built Notes (v1 implementation)

- **Registry reality**: MinIO withdrew prebuilt images from public registries
  in 2025, so the dev environment uses the filesystem adapter exactly as
  §4.1 anticipated. No MinIO container exists; none is needed.
- **Filesystem adapter mechanics**: upload URLs are HMAC-signed
  (key + size + expiry, constant-time verified) and point at the API's own
  token-authorized `PUT /tenant/catalog/media-upload/<key>` endpoint;
  binaries stream to `.data/media/` with size-cap enforcement. Reads serve
  through `GET /tenant/catalog/media-files/<key>` with immutable caching.
- **Public-read boundary**: `MediaAsset` and `ProductMedia` were added to
  the Prisma extension's public-read model whitelist — a deliberate security
  architecture decision implementing §4.4. RLS policy
  `076-public-read-active-media.sql` exposes only `status = 'active'` assets
  to `actor_kind = 'public'`, mirroring published products.
- **Schema note**: slug/SKU tenant-uniqueness remains application-enforced;
  composite DB unique constraints are a migration follow-up.
- **Dimension extraction deferred**: `width_px`/`height_px`/`duration_ms`
  columns exist but are not yet populated at confirm time (needs a decode
  step; honestly nullable in v1).
- **Reorder UX**: clients move entries earlier/later; the server computes
  position swaps transactionally. Raw position numbers are never user-facing.
