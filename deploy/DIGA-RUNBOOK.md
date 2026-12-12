# diga deployment runbook — copy-paste ordered procedure

Server: diga, 192.168.1.4, Ubuntu Server 24.04, Docker 29.10.2. LAN-only
first deployment. Everything runs as the ssh user; `docker` group membership
is assumed (otherwise prefix docker commands with sudo). diga needs outbound
internet only for pulling images and system updates — nothing inbound.

Conventions: `«...»` marks values you must replace. Generated secrets use
`openssl rand -hex 32` (hex avoids every SQL/shell quoting problem by
construction — this is deliberate, do not weaken it).

## Phase 0 — publish images (build machine / CI, not the server)

Images are built natively for linux/amd64 by the manual GitHub Actions
workflow `deploy-images` and published to private GHCR packages — one
workflow run builds all four from the same commit:

1. Actions → deploy-images → Run workflow → select the release branch/ref →
   `push=true`. The run tags every image with the exact commit SHA of the
   checked-out ref (immutable) and verifies each package is private.
2. Record the 12-character SHA from the run summary — it is the deployment
   tag. All four images share it; mixed tags are never a valid deployment.
3. Rollback identification: every past run's SHA remains pullable until
   package cleanup; the run artifact `image-manifest.txt` records digests.

Offline fallback (registry unreachable): `tooling/build-images.mjs
--platform linux/amd64` then docker save | gzip | scp as documented in
appendix A of this file. The registry path is the supported default.

## Phase 1 — registry authentication and image pull (on diga)

```sh
# 1. Create the deployment directory layout:
sudo mkdir -p /opt/marketplace/deploy /opt/marketplace/backups
sudo chown -R "$USER:$USER" /opt/marketplace

# 2. Create a read-only registry token — in GitHub (one time, in browser):
#    Settings → Developer settings → Personal access tokens (classic):
#      Name: diga-ghcr-readonly    Expiration: 90 days
#      Scopes: exactly `read:packages` — nothing else, no repo scope.
#    Fine-grained PATs do NOT work with the container registry at all
#    (verified against current GitHub documentation) — classic with the
#    single read:packages scope is the minimum working privilege. It can
#    pull images and nothing else. Store it in your password manager.

# 3. Authenticate docker on diga without persisting the token in shell
#    history or files beyond docker's own credential store:
printf '%s' '«paste-token-here»' | docker login ghcr.io -u «github-username» --password-stdin
# expect: Login Succeeded

# 4. Copy the deployment configuration (no secrets inside):
scp -r deploy/docker-compose.deploy.yml deploy/Caddyfile diga:/opt/marketplace/deploy/
scp tooling/validate-deploy-env.mjs diga:/opt/marketplace/
```

```sh
# 5. Configure .env — copy each line; «sha» is the SHA from Phase 0.
#    Image references are the full private GHCR coordinates.
cd /opt/marketplace/deploy
cat > .env <<EOF
API_HOST=api.diga.lan
STOREFRONT_HOST=shop.diga.lan
MERCHANT_HOST=merchant.diga.lan
ADMIN_HOST=admin.diga.lan
TLS_EMAIL=
BIND_ADDRESS=192.168.1.4
API_IMAGE=ghcr.io/digarepo/spareparts-api:«sha»
STOREFRONT_IMAGE=ghcr.io/digarepo/spareparts-storefront:«sha»
MERCHANT_IMAGE=ghcr.io/digarepo/spareparts-merchant-dashboard:«sha»
ADMIN_IMAGE=ghcr.io/digarepo/spareparts-platform-admin:«sha»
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
# BIND_ADDRESS pins published ports to the LAN interface only — see the
# exposure analysis in docs/ops/server-readiness-audit.md. Do not delete it.
chmod 600 .env
```

```sh
# 6. Create api.env:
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
node /opt/marketplace/validate-deploy-env.mjs --env /opt/marketplace/deploy/.env --api-env /opt/marketplace/deploy/api.env
# Must print: deployment env valid
```

```sh
# 7. Pull the four images and verify what arrived:
set -a; . ./.env; set +a
docker pull "$API_IMAGE" && docker pull "$STOREFRONT_IMAGE" && \
  docker pull "$MERCHANT_IMAGE" && docker pull "$ADMIN_IMAGE"

for img in "$API_IMAGE" "$STOREFRONT_IMAGE" "$MERCHANT_IMAGE" "$ADMIN_IMAGE"; do
  docker image inspect "$img" --format '{{.RepoTags}} {{.Os}}/{{.Architecture}}'
done
# Every line must print linux/amd64 and the same SHA tag. Anything else is
# a stop condition — mixed or wrong-architecture images are not deployable.

# Provisioning-artifact proof — the API image is the migration/RLS/seed-role
# runner; every file the provisioning chain needs must be inside it:
docker run --rm --entrypoint sh "$API_IMAGE" -c \
  'ls /app/packages/db/ops/runtime-login-role.sql /app/packages/db/ops/reference-data.sql /app/packages/db/ops/platform-staff-roles.sql /app/packages/db/ops/tenant-staff-roles.sql /app/packages/db/prisma/schema.prisma >/dev/null && echo PROVISIONING-ARTIFACTS-OK && ls /app/packages/db/rls/[0-9]*.sql | wc -l'
# expect PROVISIONING-ARTIFACTS-OK and 55 — a missing file means the image
# was built from a stale revision and cannot provision the database.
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
# Automated smoke tooling — copy and run. NOTE: Node uses its own bundled
# CA store, NOT the system trust store — the Caddy internal CA must be
# passed explicitly even after system-wide trust is configured:
scp tooling/deploy-smoke.mjs diga:/opt/marketplace/
# diga itself also needs the hostnames resolved to loopback for this — the
# Phase 4 /etc/hosts entries are per-client; on diga use:
#   echo '127.0.0.1 api.diga.lan shop.diga.lan merchant.diga.lan admin.diga.lan' | sudo tee -a /etc/hosts
# on diga, after copying the root cert out of the caddy volume:
sudo cat /var/lib/docker/volumes/deploy_caddy_data/_data/pki/authorities/local/root.crt > /opt/marketplace/diga-root.crt
NODE_EXTRA_CA_CERTS=/opt/marketplace/diga-root.crt node /opt/marketplace/deploy-smoke.mjs \
  --api https://api.diga.lan --storefront https://shop.diga.lan \
  --merchant https://merchant.diga.lan --admin https://admin.diga.lan

# Port isolation proof — from a client, these must all FAIL to connect:
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/5432' && echo "FAIL: db exposed" || echo "db isolated: OK"
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/6379' && echo "FAIL: redis exposed" || echo "redis isolated: OK"

# Interface binding proof — on diga itself. Published ports must be bound
# to the LAN interface ONLY, and nothing may listen on IPv6 for caddy:
ss -tlnp | grep -E ':(80|443)\s'
# Expect 192.168.1.4:80 / 192.168.1.4:443 — if you see 0.0.0.0, BIND_ADDRESS
# is missing from .env and exposure extends to every present/future interface.
ss -tlnp 2>/dev/null | grep -E '\[?::\]?:(80|443)' && echo "FAIL: IPv6 exposure" || echo "no IPv6 listener: OK"

# Router-side manual check (cannot be done from the server): confirm UPnP
# is disabled on the router and no port-forwarding rules exist for diga.
# Neither docker nor caddy performs UPnP/NAT-PMP mapping (no such client in
# any image), so this is a one-time verification, not a recurring risk.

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
  --entrypoint node "$API_IMAGE" /seed.mjs --products 10000 --batch 500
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
# Rollback (image-based): edit the four image tags in .env back to the
#   previous SHA (it remains pullable in the registry), then:
#     docker compose -f docker-compose.deploy.yml --env-file .env pull
#     docker compose -f docker-compose.deploy.yml --env-file .env up -d
#   Migrations are forward-only — rolling back code that already migrated
#   is a restore decision (recover the pre-upgrade dump), not an image
#   decision. Record the running SHA before every upgrade for this reason.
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

## Appendix A — offline image transfer fallback (registry unreachable)

Only when ghcr.io cannot be reached at all. On the build machine:

```sh
node tooling/build-images.mjs --platform linux/amd64
SHA=$(git rev-parse --short=12 HEAD)
mkdir -p ~/diga-images && cd ~/diga-images
for img in api storefront merchant-dashboard platform-admin; do
  docker save "spareparts-${img}:${SHA}" | gzip -1 > "spareparts-${img}-${SHA}.tar.gz"
done
scp spareparts-*-${SHA}.tar.gz diga:/opt/marketplace/images/
# On diga:
mkdir -p /opt/marketplace/images && cd /opt/marketplace/images
for f in *.tar.gz; do gunzip -c "$f" | docker load; done
# Then set the four image references in deploy/.env WITHOUT the registry
# prefix: spareparts-api:«sha» etc. Everything else in this runbook is
# identical — the compose file only cares about the image coordinates.
```
