# Deployment security review (DEP153/154)

Scope: deployment configuration, container images, compose topology, secret
handling, durability posture. Findings validated 2026-12-11 against the
implementation on `feat/phase-15x-deployment-enablement`.

## Confirmed and resolved

1. **Undeclared runtime dependencies (critical, fixed).** The API source
   directly imports `argon2`, `decimal.js`, `jose`, `ulid` but none were
   declared in `apps/api/package.json` — they survived only through dev
   hoisting. Production-pruned images crashed at boot with MODULE_NOT_FOUND.
   Fixed by declaring them at lockfile versions.
2. **Production startup hard-required S3 media (fixed).** Contradicted the
   approved lean filesystem-media profile. Validation is now provider-aware:
   explicit `MEDIA_STORAGE_PROVIDER=filesystem` requires a 32+ char
   `MEDIA_UPLOAD_SECRET`, `API_PUBLIC_URL` and a `MEDIA_STORAGE_ROOT` that
   must map to a persistent volume; absent configuration still fails closed.
3. **No media persistence volume (fixed).** The compose API service now mounts
   `mediadata` — uploads previously vanished on container recreation.
4. **Reverse-proxy IP trust missing (fixed).** Without `trust proxy` every
   request arrives from the Caddy address, collapsing per-IP rate limits into
   one shared bucket. Now trusts `loopback,linklocal,uniquelocal` — correct
   because the topology exposes no direct API port. `TRUST_PROXY=false`
   overrides for direct-exposure topologies.
5. **Browser production fallback hit `hostname:3000` (fixed).** Port 3000
   does not exist through the proxy. All apps now use same-origin `/api`
   which Caddy forwards with prefix stripping (mirroring the vite dev proxy).
   Benefit: browser traffic needs no CORS at all and cookies are first-party.
6. **Unbounded container log growth (fixed).** json-file rotation 10m x 3
   on every service — unbounded logs are a disk-exhaustion DoS vector on
   small servers.
7. **musl build fragility (fixed).** Alpine required compiling argon2 from
   source (276 MB toolchain) and OOM-killed a 2 GiB build VM. Base images
   switched to node:22-slim; see container-base-image-decision.md.

## Verified posture (no change needed)

- **Secrets in images**: none — all secrets arrive via env_file at runtime;
  `.dockerignore` excludes `.env*`; no COPY of secret-bearing paths.
- **Non-root execution**: API and storefront run as the `spareparts` user;
  nginx images run as the nginx default (unprivileged worker, port 80 inside
  the private network is acceptable since containers are never root-exposed).
- **Port exposure**: only caddy publishes 80/443. db/redis/elastic join the
  internal network with no published ports (verified in compose config).
- **Redis durability**: `appendonly yes` + `noeviction` — payment idempotency
  keys and security counters never silently evicted. maxmemory 128mb bounds
  memory exhaustion; noeviction makes pressure visible instead of corrupting
  correctness guarantees.
- **PostgreSQL durability**: postgres:16 defaults (fsync on) — correct.
- **RLS isolation incl. raw search SQL**: verified on a fresh instance —
  tenant context sees only own rows (1 visible, 0 leaked), public context
  sees published cross-tenant catalog as designed. 280 policies active.
- **Seed governance**: fails closed without explicit dev/test environment,
  dedicated seed URL, database-name confirmation and attributable operator.
- **Cookie posture**: `__Host-` prefix + Secure in production, SameSite=lax.
- **Runtime config validation**: production boots require strong JWT secrets,
  explicit Redis, deployed URLs — validated in runtime-config.spec.ts.

## Accepted risks / follow-ups (not deployment-critical)

- **pg_dump version skew**: pg 16-alpine images may emit
  `transaction_timeout` restore warnings across patch versions. Restore
  completed fully (data + 280 policies verified). Use matching major/minor
  images for backup/restore cycles in operations.
- **Elasticsearch has no authentication** (`xpack.security.enabled=false`).
  Acceptable ONLY because it joins the internal network with no published
  port. Any future topology exposing it externally must enable security —
  documented in the compose file vicinity.
- **nginx images run as root-master/unprivileged-worker** (nginx default).
  Acceptable inside the private network; the master process binding port 80
  is standard nginx docker practice.
- **Caddy admin API** is disabled by default in the official image — no
  action needed.
- Image sizes (~1.2 GB API) are dominated by production node_modules;
  transfer time over the staging uplink is a bandwidth concern, not a
  security one.
