# diga deployment runbook — copy-paste ordered procedure

Server: diga, 192.168.1.4, Ubuntu Server 24.04, Docker 29.10.2. LAN-only
first deployment. Everything runs as the ssh user; `docker` group membership
is assumed (otherwise prefix docker commands with sudo). No step requires
public internet reachability of the server except image transfer in and
Ubuntu/Docker updates.

Conventions: `«...»` marks values you must replace. Generated secrets use
`openssl rand -hex 32` (hex avoids every SQL/shell quoting problem by
construction — this is deliberate, do not weaken it).

## Phase 0 — build and transfer images (on the build machine, not the server)

```sh
# On the build machine in the repository checkout:
node tooling/validate-deploy-env.mjs   # template sanity (optional here)
node tooling/build-images.mjs --platform linux/amd64 --tag diga-1
# Produces spareparts-*:<commit-sha> plus image-manifest-<sha>.json.
# NOTE: cross-building amd64 on Apple Silicon uses emulation and takes
# hours for the api/storefront images. This is expected, one-time per
# release, and still preferable to compiling the monorepo on diga.

SHA=$(git rev-parse --short=12 HEAD)
mkdir -p ~/diga-images && cd ~/diga-images
for img in api storefront merchant-dashboard platform-admin; do
  docker save "spareparts-${img}:${SHA}" | gzip -1 > "spareparts-${img}-${SHA}.tar.gz"
done
scp spareparts-*-${SHA}.tar.gz diga:/opt/marketplace/images/
# Transfers over LAN. gzip -1 trades ratio for speed; total a few hundred MB.

# Also copy the deployment configuration (no secrets inside):
ssh diga 'mkdir -p /opt/marketplace/deploy /opt/marketplace/backups'
scp -r deploy/docker-compose.deploy.yml deploy/Caddyfile diga:/opt/marketplace/deploy/
```

## Phase 1 — load images and configure environment (on diga)

```sh
cd /opt/marketplace/images
for f in *.tar.gz; do gunzip -c "$f" | docker load; done
docker images | grep spareparts   # expect all four, tagged with the SHA
```

```sh
cd /opt/marketplace/deploy
# Create .env — copy each line, replace «sha» with the image tag:
cat > .env <<EOF
API_HOST=api.diga.lan
STOREFRONT_HOST=shop.diga.lan
MERCHANT_HOST=merchant.diga.lan
ADMIN_HOST=admin.diga.lan
TLS_EMAIL=
API_IMAGE=spareparts-api:«sha»
STOREFRONT_IMAGE=spareparts-storefront:«sha»
MERCHANT_IMAGE=spareparts-merchant-dashboard:«sha»
ADMIN_IMAGE=spareparts-platform-admin:«sha»
POSTGRES_USER=spareparts
POSTGRES_PASSWORD=$(openssl rand -hex 32)
POSTGRES_DB=spareparts
APP_DB_USER=spareparts_app_login
APP_DB_PASSWORD=$(openssl rand -hex 32)
SEARCH_PROVIDER=postgres
API_MEMORY_LIMIT=768M
DB_MEMORY_LIMIT=2G
EOF
# IMPORTANT: the heredoc above generates the two database secrets inline.
# Record them NOW into your password manager — they are not recoverable
# from this transcript later, though they remain readable in this file.
chmod 600 .env
```

```sh
# Create api.env:
cat > api.env <<EOF
NODE_ENV=production
PORT=3000
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
JWT_REFRESH_SECRET=$(openssl rand -hex 32)
CORS_ORIGINS=https://shop.diga.lan,https://merchant.diga.lan,https://admin.diga.lan
MERCHANT_DASHBOARD_URL=https://merchant.diga.lan
PLATFORM_ADMIN_URL=https://admin.diga.lan
STOREFRONT_URL=https://shop.diga.lan
MAIL_PROVIDER=log
MAIL_FROM=no-reply@diga.lan
MEDIA_STORAGE_PROVIDER=filesystem
MEDIA_UPLOAD_SECRET=$(openssl rand -hex 32)
API_PUBLIC_URL=https://api.diga.lan
PAYMENT_PROVIDER_DRIVER=chapa
CHAPA_ENVIRONMENT=test
CHAPA_PRIVATE_KEY=«CHAPA_TEST_key-from-chapa-dashboard»
CHAPA_WEBHOOK_SECRET=$(openssl rand -hex 32)
EOF
chmod 600 api.env
# NOTE: MAIL_PROVIDER=log records mail without delivery. Staff invitations
# therefore cannot arrive by email in this phase — accept invitation links
# by reading them from the API log or the notification_events table, or
# configure MAIL_PROVIDER=resend with a verified sender (documented in
# docs/ops/deployment-runbook.md).
```

Validate before touching anything else:

```sh
# Copy the validator once from the repo (single file, no dependencies):
#   scp tooling/validate-deploy-env.mjs diga:/opt/marketplace/
node /opt/marketplace/validate-deploy-env.mjs --env /opt/marketplace/deploy/.env --api-env /opt/marketplace/deploy/api.env
# Must print: deployment env valid
```

## Phase 2 — database initialization

Start only the database:

```sh
cd /opt/marketplace/deploy
docker compose -f docker-compose.deploy.yml --env-file .env up -d db
docker compose -f docker-compose.deploy.yml --env-file .env ps   # db healthy within ~30s
```

Apply migrations and policies using the API image itself as the provisioning
runner — it carries the prisma CLI, schema, all migrations, all RLS and ops
files **[verified contents]**. Nothing is installed on the host.

```sh
# Load the secrets into the shell for provisioning commands:
set -a; . ./.env; set +a
PROV="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}"
NET=$(docker network ls --format '{{.Name}}' | grep internal | head -1)
echo "internal network: $NET"   # expect deploy_internal or similar

runprov() {
  docker run --rm -i --network "$NET" -e DATABASE_URL="$PROV" \
    --entrypoint sh spareparts-api:${API_IMAGE##*:} -c "$1"
}

# 1. Prisma migrations (57 at the time of writing):
runprov 'cd /app/packages/db && npx prisma migrate deploy' \
  && echo MIGRATIONS-OK

# 2. Ordered RLS application (55 files, order is significant):
runprov 'cd /app/packages/db && for f in rls/[0-9]*.sql; do
  npx prisma db execute --file "$f" || exit 1
done' && echo RLS-OK

# 3. Role taxonomy + reference data (idempotent, both required):
#    platform/tenant staff roles gate invitations and access; reference
#    statuses are foreign-keyed operational vocabulary — catalog, carts and
#    checkout are non-functional without them. These are NOT seeds.
runprov 'cd /app/packages/db && npx prisma db execute --file ops/platform-staff-roles.sql && npx prisma db execute --file ops/tenant-staff-roles.sql && npx prisma db execute --file ops/reference-data.sql' \
  && echo ROLES-OK

# 4. Runtime login role — the least-privileged principal the API uses.
#    sed substitutes the hex password before the SQL leaves the host;
#    the file inside the image is never modified.
docker run --rm -i --network "$NET" -e DATABASE_URL="$PROV" \
  --entrypoint sh spareparts-api:${API_IMAGE##*:} -c \
  "cd /app/packages/db && sed \"s|:'app_db_password'|'${APP_DB_PASSWORD}'|g\" ops/runtime-login-role.sql | npx prisma db execute --stdin" \
  && echo RUNTIME-ROLE-OK
```

Verify before continuing — the most important checks in this runbook.
`prisma db execute` prints "Script executed successfully" even for empty
input (verified) — its success message is not evidence of effect. These
queries are the evidence:

```sh
docker compose -f docker-compose.deploy.yml --env-file .env exec db \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -c \
  "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='spareparts_app_login'"
# Must print: f|f   (neither superuser nor RLS bypass)

docker compose -f docker-compose.deploy.yml --env-file .env exec db \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -c \
  "SELECT (SELECT count(*) FROM pg_policies) || ' policies, ' ||
         (SELECT count(*) FROM \"ProductStatus\") || '/' ||
         (SELECT count(*) FROM \"CartStatus\") || '/' ||
         (SELECT count(*) FROM \"OrderStatus\") || ' statuses'"
# Must print: 280 policies, 3/5/6 statuses
```

## Phase 3 — start the stack

```sh
docker compose -f docker-compose.deploy.yml --env-file .env up -d
docker compose -f docker-compose.deploy.yml --env-file .env ps
# api must become healthy (healthcheck hits /health/ready); caddy/storefront/
# dashboards running. Watch api logs for a clean Nest boot:
docker compose -f docker-compose.deploy.yml --env-file .env logs api | tail -5
```

## Phase 4 — client access setup (each client device)

```sh
# /etc/hosts on each client (Linux/macOS):
192.168.1.4 api.diga.lan shop.diga.lan merchant.diga.lan admin.diga.lan

# Trust the Caddy local CA once per client — copy it off the server:
scp diga:/var/lib/docker/volumes/deploy_caddy_data/_data/pki/authorities/local/root.crt ~/diga-root.crt
# macOS:   open ~/diga-root.crt and mark trusted in Keychain Access, or:
#   sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ~/diga-root.crt
# Linux:   sudo cp ~/diga-root.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates
# (Reading /var/lib/docker directly needs sudo on diga: use sudo cat ... | ssh.)
```

## Phase 5 — smoke verification

```sh
# From any client after Phase 4:
curl -fsS https://api.diga.lan/health/ready    # expect {"ok":true,...}
curl -fsSI https://shop.diga.lan/              # expect 200/304 HTML
curl -fsSI https://merchant.diga.lan/          # expect 200, index.html (SPA fallback)
curl -fsSI https://admin.diga.lan/             # expect 200, index.html
# Or automated once tooling is copied: node deploy-smoke.mjs --api ... (see file)

# Port isolation proof — from a client, these must all FAIL to connect:
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/5432' && echo "FAIL: db exposed" || echo "db isolated: OK"
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/6379' && echo "FAIL: redis exposed" || echo "redis isolated: OK"

# Boot proof of the postgres search provider (no ES anywhere in lean):
docker compose -f docker-compose.deploy.yml --env-file .env logs api | grep -i elasticsearch | head -2
# Expect nothing beyond startup config lines — no retry loops.
```

## Phase 6 — tenant bootstrap and synthetic data

Follow docs/ops/deployment-runbook.md sections for tenant and platform-admin
bootstrap (invite acceptance flow). Then optionally seed the benchmark
catalog for DEP155 measurements:

```sh
scp tooling/seed-bench-catalog.mjs diga:/opt/marketplace/
# After copying, run inside a one-off container against the internal network
# (TENANT is the bootstrapped tenant ULID):
docker run --rm -i --network "$NET" \
  -e DATABASE_URL="$PROV" -e BENCH_TENANT_ID=«tenant-ulid» \
  -v /opt/marketplace/seed-bench-catalog.mjs:/seed.mjs:ro \
  --entrypoint node spareparts-api:«sha» /seed.mjs --products 10000 --batch 500
```

## Phase 7 — backups, restore, rollback, migration

```sh
# Nightly logical backup (cron or manual). Keep dumps off-box over ssh:
docker compose -f docker-compose.deploy.yml --env-file .env exec db \
  pg_dump -U spareparts -Fc spareparts > /opt/marketplace/backups/spareparts-$(date +%F).dump
# Copy off-box: scp diga:/opt/marketplace/backups/*.dump <safe-host>:
# NOTE: single-disk server — same-disk copies are not disaster recovery.
# This is an accepted temporary-staging risk, not a production posture.

# Restore: docs/ops/restore-drill.md (execute once as deployment evidence).
# Rollback: redeploy the previous image tags in .env (they remain loaded),
#   docker compose up -d — migrations are forward-only, so rollback of code
#   that already migrated is a restore decision, not an image decision.
# Migration to the 3020 server: fresh Ubuntu install, same runbook, restore
#   the latest dump, switch /etc/hosts entries. Portability is by design.
```

## Phase 8 — monitoring and first performance evidence

```sh
docker stats --no-stream   # container memory vs limits
docker compose -f docker-compose.deploy.yml --env-file .env exec db \
  psql -U spareparts -d spareparts -c \
  "SELECT count(*) FROM pg_stat_activity"    # connection census
free -g; df -h /var/lib/docker
# Benchmark harness: docs/ops/benchmarking-plan.md, tooling/bench-deploy.mjs
# Record results as diga evidence — they are HDD-constrained numbers, not
# SSD VPS qualification. That labeling is deliberate.
```

## Troubleshooting

- API restart-looping: `logs api` — production config validation fails
  closed with explicit messages (payment driver, secrets, media config).
- Caddy not serving: `logs caddy` — confirm no ACME outbound attempts
  (tls internal is active) and that client devices trust the local CA.
- Blank SPA with 200 responses: normal until a tenant and bootstrap exist.
- Permission denied reading caddy_data: use sudo on diga for /var/lib/docker.
