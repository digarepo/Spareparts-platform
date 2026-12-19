# Desktop staging server setup (DEP154)

Reproducible installation for the dedicated Ubuntu Server 24.04 LTS desktop
used as the staging and infrastructure laboratory. Synthetic data and
sandbox credentials only — never production secrets or customer data.

## 1. Operating system

1. Install Ubuntu Server 24.04 LTS with default partitioning on the SSD if
   one is fitted. Database measurements on the HDD are unrepresentative of
   any cloud VPS (roughly 100x slower random I/O) — if only the HDD exists,
   use the box for functional verification, not performance evidence.
2. Update: `sudo apt update && sudo apt full-upgrade -y`
3. Optional but recommended: `sudo apt install -y qemu-guest-agent smartmontools`

## 2. Docker

```sh
sudo apt install -y docker.io docker-buildx docker-compose-v2
sudo usermod -aG docker "$USER"   # re-login afterwards
docker version && docker compose version
```

## 3. Repository and images

Images are built externally (a development machine or CI), never on the
staging server. Transfer options:

```sh
# On the build host — automated, commit-SHA tagged, digest-recorded:
# (cross-builds linux/amd64 automatically from Apple Silicon when passed)
node tooling/build-images.mjs --platform linux/amd64

# Produces spareparts-*:<commit-sha> tags plus image-manifest-<sha>.json
# with digests and sizes. Record the manifest with the deployment evidence.

# Transfer (either a private registry, or over ssh — note image sizes,
# the API image is ~1.2 GB uncompressed, compress before transfer):
docker save spareparts-api:<sha> | gzip | ssh staging 'gunzip | docker load'
# ... repeat per image, or script the loop per the manifest
```

On the staging server, copy the repository's `deploy/` directory plus
`packages/db` (migrations and RLS policy files) — nothing else is needed.

## 4. Environment

```sh
cd deploy
cp env.deploy.example .env        # compose variable substitution
cp api.env.example api.env        # API runtime environment
```

Fill both. Generate secrets with `openssl rand -base64 48`. For
payment-independent staging set `PAYMENT_PROVIDER_DRIVER=disabled` in
`api.env` (no provider credentials needed); for payment validation use a
real provider driver with provider-side test credentials only. Set the
image tags to the transferred commit SHA.

Validate before deploying — fails loudly on missing/placeholder secrets and
CORS/hostname mismatches:

```sh
node tooling/validate-deploy-env.mjs
```

## 5. Database initialization

```sh
# Start infrastructure first:
docker compose --env-file .env -f docker-compose.deploy.yml up -d db redis

# Apply migrations + RLS policies from a migration-capable connection.
# Use the repo checkout on the staging server:
cd packages/db
DATABASE_URL="postgresql://spareparts:<password>@localhost:5432/spareparts" \
  npx prisma migrate deploy --schema=prisma/schema.prisma
# Apply the ordered RLS phase (see docs/ops/deployment-runbook.md):
for f in rls/*.sql; do psql "$DATABASE_URL" -f "$f"; done
# Tenant bootstrap + role provisioning per docs/ops/deployment-runbook.md.
```

The db container port is NOT published by default. For migration access,
publish temporarily with `-p` override or run migrations through a
throwaway container on the internal network:

```sh
docker compose --env-file .env -f docker-compose.deploy.yml run --rm \
  --no-deps -v "$PWD:/work" -w /work/packages/db node:22-alpine \
  sh -c "npm ci --omit=dev && npx prisma migrate deploy --schema=prisma/schema.prisma"
```

## 6. Application startup and verification

```sh
cd deploy
docker compose --env-file .env -f docker-compose.deploy.yml up -d
docker compose --env-file .env -f docker-compose.deploy.yml ps
```

Automated smoke checks (readiness, SPA fallback, HTML serving):

```sh
node tooling/deploy-smoke.mjs --api https://$API_HOST \
  --storefront https://$STOREFRONT_HOST --merchant https://$MERCHANT_HOST \
  --admin https://$ADMIN_HOST
```

Manual verification checklist:

1. `curl -fs https://$API_HOST/health/ready` returns ready.
2. Storefront renders catalog pages at `https://$STOREFRONT_HOST`.
3. Merchant dashboard loads and authenticates at `https://$MERCHANT_HOST`.
4. Platform admin loads at `https://$ADMIN_HOST`.
5. Search returns results with `SEARCH_PROVIDER=postgres` and zero
   elasticsearch containers running — the lean profile proof.
6. `docker stats` idle snapshot recorded for the sizing evidence base.

## 7. Backups

```sh
# Nightly logical backup, retained off-box:
docker compose -f docker-compose.deploy.yml exec db \
  pg_dump -U spareparts -Fc spareparts > backups/spareparts-$(date +%F).dump
```

Restore drill procedure already exists: `docs/ops/restore-drill.md`.
Execute it once on the staging server as deployment evidence.

## 8. Simulating smaller VPS allocations

The deploy compose carries per-service memory limits. To simulate the
4 GB VPS target, constrain docker daemon-level memory or use systemd
cgroup limits on the docker service; to simulate vCPU counts use
`cpuset`/`cpus` deploy keys. Record which configuration each benchmark
ran under — mixing evidence across configurations invalidates comparisons.

## 9. Public HTTPS endpoints for payment validation (DEP156)

The Ethio Telecom uplink (~1-2 Mbps upload) is sufficient for webhook
validation but NOT for load testing. Options in preference order:

1. A tunnel service with a stable hostname (cloudflared or equivalent)
   pointing at caddy — simplest, no router changes.
2. Router port forwarding if the ISP provides a public IP (often CGNAT —
   verify before relying on it).

Payment sandbox callback URLs then use `https://$API_HOST/api/...` webhook
paths. Validate signature verification, duplicate delivery and out-of-order
arrival per the payment test evidence standards. Never use live keys.
