#!/usr/bin/env bash
# real-rehearsal-entry — inside the disposable runner container: builds the
# real /opt/marketplace layout, starts real infrastructure, then executes
# diga-deploy for a full previous-release -> target-release -> rollback
# cycle against real published images.
set -uo pipefail
exec 2>&1

SCRIPT=/usr/local/libexec/lemekina/diga-deploy
DEPLOY=/opt/marketplace/deploy

# Previous approved release (run 50885732004) and target release (be7cbc6).
PREV_API='ghcr.io/digarepo/spareparts-api@sha256:a2e44dbd88f09279c158fffb726a2741aa634e9b7259193f2abdbe24c97eb0d0'
PREV_SF='ghcr.io/digarepo/spareparts-storefront@sha256:fbbdd6fb3df4c4e7f9af41abcf9fb28652469424bd4620a6e38fe9d4c103dfb3'
PREV_MERCH='ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:3fd45a566638ac52dfc9d7acd1dae22829838947ef1fe3a243a40d4132261638'
PREV_ADMIN='ghcr.io/digarepo/spareparts-platform-admin@sha256:a679e5d6cd25c7396f03b09c5b2f041b642b05bc34ad6b5ed934428b2d2b6638'
PREV_SHA='7e79a4fe2ff86094a4f13d7eb0090acfea3cf530'

NEW_API='ghcr.io/digarepo/spareparts-api@sha256:93b875a4484f5d3c5baeb709674e71f3f8a8481ab764f33d837fbe4f877d9e5a'
NEW_SF='ghcr.io/digarepo/spareparts-storefront@sha256:41cc9fe224f6bbceb8a074f8e7a47ae5bbf59e0ef7d19abc63e4a0cb26d2c611'
NEW_MERCH='ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:1368c4d4cfce332e3105cb5073288bbb02b537d5bbb4a5b01aa0d286b343ae1f'
NEW_ADMIN='ghcr.io/digarepo/spareparts-platform-admin@sha256:48405cbcd7326cfee89ccbae369bc68fbb016ae650a100bd322dc5d7c64ccd8c'
NEW_SHA='be7cbc634856b89c09d7a8d47f1dfaab4e3e966b'

echo '=== real rehearsal: inner daemon ==='
# dind: start the inner dockerd and pin the CLI to its unix socket —
# container tooling may inject DOCKER_HOST pointing elsewhere.
export DOCKER_HOST=unix:///var/run/docker.sock
unset DOCKER_TLS_VERIFY DOCKER_CERT_PATH
# Published images are linux/amd64 only; the inner daemon must default to
# that platform (runs under emulation on arm64 rehearsal hosts).
export DOCKER_DEFAULT_PLATFORM=linux/amd64
dockerd >/tmp/dockerd.log 2>&1 &
for i in $(seq 1 30); do
  docker info >/dev/null 2>&1 && break
  [ "$i" = "30" ] && { echo 'FATAL: inner dockerd never started'; tail -20 /tmp/dockerd.log; exit 1; }
  sleep 1
done
docker version --format '{{.Server.Version}}'

echo '=== real rehearsal: environment ==='
install -d -o root -g root -m 0755 /usr/local/libexec/lemekina
install -o root -g root -m 0755 /src/diga-deploy "$SCRIPT"
install -d -o root -g root -m 0700 "$DEPLOY" /opt/marketplace/backups /opt/marketplace/deploy-state
chmod 755 /opt/marketplace

# Rehearsal copies: drop resource limits (cgroup delegation is unavailable
# in the disposable inner daemon) and disable app-image healthchecks
# (timing-based and flaky under QEMU emulation). The script still verifies
# real container state plus real HTTP behavior; db/redis healthchecks stay
# because depends_on service_healthy needs them. The healthcheck override
# rides the script's own optional -f chain exactly like DIGA's override.
sed -e :a -e 'N;$!ba' \
  -e 's/    deploy:\n      resources:\n        limits:\n          memory: [^\n]*\n//g' \
  /src/docker-compose.deploy.yml > /tmp/compose-stripped.yml
grep -q 'memory:' /tmp/compose-stripped.yml && { echo 'FATAL: memory-limit strip failed'; exit 1; }
install -o root -g root -m 0644 /tmp/compose-stripped.yml "$DEPLOY/docker-compose.deploy.yml"
cat > "$DEPLOY/docker-compose.storefront-fix.yml" <<'EOF'
# Rehearsal-only: disable app-image healthchecks (flaky under emulation)
# and cap node heap sizes: QEMU user-mode emulation inflates RSS and the
# rehearsal VM is small, so unconstrained heaps get containers OOM-killed.
services:
  api:
    healthcheck: {disable: true}
    environment: {NODE_OPTIONS: '--max-old-space-size=512'}
  storefront:
    healthcheck: {disable: true}
    environment: {NODE_OPTIONS: '--max-old-space-size=256'}
  merchant-dashboard:
    healthcheck: {disable: true}
    environment: {NODE_OPTIONS: '--max-old-space-size=256'}
  platform-admin:
    healthcheck: {disable: true}
    environment: {NODE_OPTIONS: '--max-old-space-size=256'}
EOF
chmod 644 "$DEPLOY/docker-compose.storefront-fix.yml"

cat > "$DEPLOY/.env" <<'EOF'
POSTGRES_USER=spareparts
POSTGRES_PASSWORD=rehearsal-provisioning-secret
POSTGRES_DB=spareparts
APP_DB_PASSWORD=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
APP_DB_USER=spareparts_app_login
API_HOST=api.localtest
STOREFRONT_HOST=store.localtest
MERCHANT_HOST=merchant.localtest
ADMIN_HOST=admin.localtest
TLS_EMAIL=
BIND_ADDRESS=127.0.0.1
HTTP_PORT=18080
HTTPS_PORT=18443
EOF

cat > "$DEPLOY/api.env" <<'EOF'
NODE_ENV=production
JWT_ACCESS_SECRET=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
JWT_REFRESH_SECRET=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
MEDIA_STORAGE_PROVIDER=filesystem
MEDIA_UPLOAD_SECRET=media-upload-secret-padded-for-rehearsal-0123456789
API_PUBLIC_URL=http://api:3000
CORS_ORIGINS=http://localhost:3001
MERCHANT_DASHBOARD_URL=http://merchant-dashboard
PLATFORM_ADMIN_URL=http://platform-admin
STOREFRONT_URL=http://storefront:3001
MAIL_PROVIDER=log
MAIL_FROM=rehearsal@example.invalid
PAYMENT_PROVIDER_DRIVER=disabled
CHECKOUT_PRICE_TAX_TREATMENT=inclusive
CHECKOUT_VAT_RATE=0.15
CHECKOUT_SHIPPING_FLAT_AMOUNT=50.00
CHECKOUT_SHIPPING_FREE_THRESHOLD=2000.00
EOF

printf 'api.localtest {\n\trespond /healthz 200\n}\n' > "$DEPLOY/Caddyfile"
chmod 600 "$DEPLOY/.env" "$DEPLOY/api.env"
chmod 644 "$DEPLOY/Caddyfile"

write_manifest() {
  local target="$1" api="$2" sf="$3" merch="$4" admin="$5" sha="$6"
  cat > "$target" <<EOF
API_IMAGE=$api
STOREFRONT_IMAGE=$sf
MERCHANT_IMAGE=$merch
ADMIN_IMAGE=$admin
RELEASE_SHA=$sha
EOF
  chmod 600 "$target"
}

echo '=== real rehearsal: clean slate ==='
# Prior runs may leave project resources — including a still-running
# database when a previous harness died before its cleanup — and the media
# volume in particular must be recreated by the api image mount so it
# inherits the uid-999 mountpoint ownership rather than a helper image's
# empty root dir. Every project container is force-removed first: an in-use
# volume cannot be deleted, and a surviving database would silently turn
# the "fresh install" leg into an upgrade over a migrated schema.
for c in $(docker ps -aq --filter 'name=deploy-' 2>/dev/null); do
  docker rm -f "$c" >/dev/null 2>&1 || true
done
docker compose -p deploy --env-file "$DEPLOY/.env" -f "$DEPLOY/docker-compose.deploy.yml" -f "$DEPLOY/docker-compose.storefront-fix.yml" down -v --remove-orphans >/dev/null 2>&1 || true
docker volume rm deploy_mediadata deploy_pgdata deploy_redisdata >/dev/null 2>&1 || true
if docker volume ls --format '{{.Name}}' | grep -qE '^deploy_(mediadata|pgdata|redisdata)$'; then
  echo 'FATAL: deploy volumes survived cleanup; rehearsal would not run on a clean slate'
  exit 1
fi
if [ -n "$(docker ps -aq --filter 'name=deploy-' 2>/dev/null)" ]; then
  echo 'FATAL: deploy containers survived cleanup'
  exit 1
fi
echo 'clean slate verified'

echo '=== real rehearsal: infrastructure up (real postgres + redis) ==='
cd "$DEPLOY"
# Manual compose calls interpolate the whole file, so the image variables
# must exist even though diga-deploy exports its own during its runs.
export API_IMAGE="$PREV_API" STOREFRONT_IMAGE="$PREV_SF" \
       MERCHANT_IMAGE="$PREV_MERCH" ADMIN_IMAGE="$PREV_ADMIN"
docker compose -p deploy --env-file .env -f docker-compose.deploy.yml -f docker-compose.storefront-fix.yml up -d db redis
for i in $(seq 1 30); do
  st=$(docker inspect --format '{{.State.Health.Status}}' deploy-db-1 2>/dev/null || echo missing)
  [ "$st" = "healthy" ] && break
  [ "$i" = "30" ] && { echo 'FATAL: db never became healthy'; exit 1; }
  sleep 2
done
echo 'db healthy'

run_deploy() {
  bash "$SCRIPT" --deploy
}

echo '=== real rehearsal: bind-mount sanity probe ==='
echo PROBEDATA > /opt/marketplace/backups/probe.txt
docker run --rm -v /opt/marketplace/backups:/b:ro alpine cat /b/probe.txt || echo 'PROBE FAILED'
rm -f /opt/marketplace/backups/probe.txt

# Generates a real operator approval manifest: checksums are calculated
# from the actual migration file bytes inside the given target image in one
# throwaway container invocation, exactly the evidence the script itself
# computes at deployment time.
gen_approval() {
  local image="$1" release_sha="$2" pending_file="$3" out="$4"
  local hashes n
  hashes=$(docker run --rm --platform linux/amd64 --entrypoint sh "$image" -c \
    'cd /app/packages/db && for d in prisma/migrations/*/; do sha256sum "${d}migration.sql" 2>/dev/null; done') \
    || { echo 'FATAL: image checksum extraction failed'; exit 1; }
  n=0
  : > "$out.tmp"
  while IFS= read -r m; do
    [ -n "$m" ] || continue
    line=$(printf '%s\n' "$hashes" | grep "prisma/migrations/${m}/migration.sql\$" || true)
    [ -n "$line" ] || { echo "FATAL: no checksum evidence in image for $m"; exit 1; }
    h=$(printf '%s' "$line" | awk '{print $1}')
    printf '%s  %s/migration.sql\n' "$h" "$m" >> "$out.tmp"
    n=$((n + 1))
  done < "$pending_file"
  {
    echo 'approval_version=1'
    echo "release_sha=${release_sha}"
    echo "api_image=${image}"
    echo 'approved_by=rehearsal-operator'
    echo "approved_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "migration_count=${n}"
    cat "$out.tmp"
  } > "$out"
  rm -f "$out.tmp"
  chmod 600 "$out"
  echo "approval manifest generated: ${n} migration(s) bound to ${release_sha:0:12}"
}

echo '=== real rehearsal: deploy 1 - fresh install of previous release ==='
write_manifest "$DEPLOY/release.env" "$PREV_API" "$PREV_SF" "$PREV_MERCH" "$PREV_ADMIN" "$PREV_SHA"
# Fresh install: every migration in the previous release is pending and 13
# of them legitimately replace constraints or indexes — the deployment must
# block without approval even for the previous release. Verify that first.
if run_deploy; then
  echo 'FATAL: previous-release deploy succeeded without approval despite flagged migrations'
  exit 1
fi
grep -q 'no operator approval manifest' /opt/marketplace/deploy-state/deploy.log \
  && echo 'NEGATIVE PASS: deploy 1 blocked without approval' \
  || { echo 'FATAL: deploy 1 blocked for an unexpected reason'; tail -30 /opt/marketplace/deploy-state/deploy.log; exit 1; }
# Every migration in the image is pending on a fresh database.
docker run --rm --platform linux/amd64 --entrypoint sh "$PREV_API" -c \
  'cd /app/packages/db && ls -1 prisma/migrations' | grep -E '^[0-9]{14}_[a-zA-Z0-9_]+$' | LC_ALL=C sort > /tmp/prev-all-migrations.txt
[ -s /tmp/prev-all-migrations.txt ] || { echo 'FATAL: previous image migration listing empty'; exit 1; }
gen_approval "$PREV_API" "$PREV_SHA" /tmp/prev-all-migrations.txt "$DEPLOY/migration-approval.manifest"
run_deploy || { echo 'FATAL: previous-release deploy failed with valid approval'; tail -30 /opt/marketplace/deploy-state/deploy.log; exit 1; }
grep -q 'operator migration approval validated' /opt/marketplace/deploy-state/deploy.log \
  && echo 'approval validation evidence present in deployment log' \
  || { echo 'FATAL: approval validation evidence missing from log'; exit 1; }
echo 'DEPLOY 1 PASSED (previous release live, approved migration set)'

echo '=== real rehearsal: deploy 2 - upgrade to target release ==='
write_manifest "$DEPLOY/release.env" "$NEW_API" "$NEW_SF" "$NEW_MERCH" "$NEW_ADMIN" "$NEW_SHA"
# The deploy-1 approval is stale for the new release: it must reject.
if run_deploy; then
  echo 'FATAL: target-release deploy succeeded with a stale approval present'
  exit 1
fi
grep -q 'stale or mismatched approval' /opt/marketplace/deploy-state/deploy.log \
  && echo 'NEGATIVE PASS: stale approval rejected for target release' \
  || { echo 'FATAL: stale-approval rejection evidence missing'; tail -30 /opt/marketplace/deploy-state/deploy.log; exit 1; }
# The real pending set: target image migrations minus the live applied set.
docker run --rm --platform linux/amd64 --entrypoint sh "$NEW_API" -c \
  'cd /app/packages/db && ls -1 prisma/migrations' | grep -E '^[0-9]{14}_[a-zA-Z0-9_]+$' | LC_ALL=C sort > /tmp/new-all-migrations.txt
docker exec deploy-db-1 psql postgresql://spareparts:rehearsal-provisioning-secret@localhost:5432/spareparts -tAc \
  'select migration_name from _prisma_migrations order by migration_name' 2>/dev/null | LC_ALL=C sort > /tmp/applied-migrations.txt
[ -s /tmp/applied-migrations.txt ] || { echo 'FATAL: applied migration query empty'; exit 1; }
comm -23 /tmp/new-all-migrations.txt /tmp/applied-migrations.txt > /tmp/pending-upgrade.txt
echo "upgrade pending set: $(wc -l < /tmp/pending-upgrade.txt | tr -d ' ') migration(s)"
gen_approval "$NEW_API" "$NEW_SHA" /tmp/pending-upgrade.txt "$DEPLOY/migration-approval.manifest"
run_deploy || { echo 'FATAL: target-release deploy failed with matching approval'; tail -30 /opt/marketplace/deploy-state/deploy.log; exit 1; }
grep -q 'migration assessment passed (operator-approved set' /opt/marketplace/deploy-state/deploy.log \
  && echo 'POSITIVE PASS: flagged migrations passed only with matching authorization' \
  || { echo 'FATAL: operator-approved assessment evidence missing'; exit 1; }
echo 'DEPLOY 2 PASSED (target release live, real backup + restore verification exercised)'

echo '=== real rehearsal: rollback to previous release ==='
bash "$SCRIPT" --rollback || { echo 'FATAL: rollback failed'; tail -30 /opt/marketplace/deploy-state/deploy.log; exit 1; }
echo 'ROLLBACK PASSED'

echo '=== real rehearsal: cleanup ==='
docker compose -p deploy --env-file .env -f docker-compose.deploy.yml -f docker-compose.storefront-fix.yml down -v --remove-orphans || true
docker rm -f diga-restore-verify-* >/dev/null 2>&1 || true
echo '=== REAL REHEARSAL PASSED ==='
