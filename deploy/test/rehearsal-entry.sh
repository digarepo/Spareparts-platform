#!/usr/bin/env bash
# rehearsal-entry — in-container scenario runner for diga-deploy.
set -u
export STUB_STATE=/stub
export STUB_BACKUP_DIR=/opt/marketplace/backups
SCRIPT=/usr/local/libexec/lemekina/diga-deploy

API_REF='ghcr.io/digarepo/spareparts-api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
SF_REF='ghcr.io/digarepo/spareparts-storefront@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
MERCH_REF='ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
ADMIN_REF='ghcr.io/digarepo/spareparts-platform-admin@sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
OLD_API_REF='ghcr.io/digarepo/spareparts-api@sha256:1111111111111111111111111111111111111111111111111111111111111111'
OLD_SF_REF='ghcr.io/digarepo/spareparts-storefront@sha256:2222222222222222222222222222222222222222222222222222222222222222'
OLD_MERCH_REF='ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:3333333333333333333333333333333333333333333333333333333333333333'
OLD_ADMIN_REF='ghcr.io/digarepo/spareparts-platform-admin@sha256:4444444444444444444444444444444444444444444444444444444444444444'
SHA='0123456789abcdef0123456789abcdef01234567'

install -d -m 755 /usr/local/libexec/lemekina
install -m 755 /src/diga-deploy "$SCRIPT"
install -m 755 /src/docker-stub /usr/local/bin/docker
useradd -m diga 2>/dev/null || true

# ---------------------------------------------------------------- helpers

reset_world() {
  rm -rf /opt/marketplace "$STUB_STATE"
  mkdir -p /opt/marketplace/deploy /opt/marketplace/backups /opt/marketplace/deploy-state \
           "$STUB_STATE/containers" "$STUB_STATE/db" "$STUB_STATE/fail" "$STUB_STATE/empty"
  : > "$STUB_STATE/images-present"; : > "$STUB_STATE/invocations.log"
  chown -R root:root /opt/marketplace
  chmod 755 /opt/marketplace
  chmod 700 /opt/marketplace/deploy /opt/marketplace/deploy-state /opt/marketplace/backups

  cat > /opt/marketplace/deploy/.env <<'EOF'
POSTGRES_USER=spareparts
POSTGRES_PASSWORD=provision-secret
POSTGRES_DB=spareparts
APP_DB_PASSWORD=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
EOF
  cat > /opt/marketplace/deploy/api.env <<'EOF'
NODE_ENV=production
JWT_ACCESS_SECRET=jwt-access-secret-value-padded-to-length
JWT_REFRESH_SECRET=jwt-refresh-secret-value-padded-to-length
MEDIA_STORAGE_PROVIDER=filesystem
MEDIA_UPLOAD_SECRET=media-upload-secret-value-padded
API_PUBLIC_URL=https://api.diga.lan
CHECKOUT_PRICE_TAX_TREATMENT=inclusive
CHECKOUT_VAT_RATE=0.15
CHECKOUT_SHIPPING_FLAT_AMOUNT=50.00
CHECKOUT_SHIPPING_FREE_THRESHOLD=2000.00
EOF
  printf '# caddy\n' > /opt/marketplace/deploy/Caddyfile
  printf '# compose\n' > /opt/marketplace/deploy/docker-compose.deploy.yml
  chmod 600 /opt/marketplace/deploy/.env /opt/marketplace/deploy/api.env
  chmod 644 /opt/marketplace/deploy/Caddyfile /opt/marketplace/deploy/docker-compose.deploy.yml

  cat > /opt/marketplace/deploy/release.env <<EOF
API_IMAGE=$API_REF
STOREFRONT_IMAGE=$SF_REF
MERCHANT_IMAGE=$MERCH_REF
ADMIN_IMAGE=$ADMIN_REF
RELEASE_SHA=$SHA
EOF
  chmod 600 /opt/marketplace/deploy/release.env

  echo '0xMEDIAKEY' > "$STUB_STATE/db/media_key"
  echo '17' > "$STUB_STATE/db/product_count"
  echo '9'  > "$STUB_STATE/db/account_count"
  echo '42' > "$STUB_STATE/db/migrations_count"
  echo '2'  > "$STUB_STATE/db/posture"
  printf '20200101000000_a\n20200202000000_b\n' > "$STUB_STATE/db/applied_migrations"
  printf '20261222120000_shipment_item_returns\n' > "$STUB_STATE/db/pending"
  printf 'inclusive\n' > "$STUB_STATE/db/policy_CHECKOUT_PRICE_TAX_TREATMENT"
  printf '0.15\n'      > "$STUB_STATE/db/policy_CHECKOUT_VAT_RATE"
  printf '50.00\n'     > "$STUB_STATE/db/policy_CHECKOUT_SHIPPING_FLAT_AMOUNT"
  printf '2000.00\n'   > "$STUB_STATE/db/policy_CHECKOUT_SHIPPING_FREE_THRESHOLD"

  printf '%s|running|false|none\n' "$OLD_API_REF"   > "$STUB_STATE/containers/deploy-api-1"
  printf '%s|running|false|none\n' "$OLD_SF_REF"    > "$STUB_STATE/containers/deploy-storefront-1"
  printf '%s|running|false|none\n' "$OLD_MERCH_REF" > "$STUB_STATE/containers/deploy-merchant-dashboard-1"
  printf '%s|running|false|none\n' "$OLD_ADMIN_REF" > "$STUB_STATE/containers/deploy-platform-admin-1"
  printf 'postgres:16-alpine|running|false|healthy\n' > "$STUB_STATE/containers/deploy-db-1"
  printf 'redis:7-alpine|running|false|none\n'        > "$STUB_STATE/containers/deploy-redis-1"
}

flag() { touch "$STUB_STATE/fail/$1"; }

# Replicates the stub's migration_sql byte content so approval checksums
# bind exactly what the stub will serve at runtime.
hash_for() {
  local mname="$1"
  if [ -f "$STUB_STATE/fail/sqltamper" ]; then
    printf 'ALTER TABLE x DROP COLUMN tampered;\n'
  elif [ -f "$STUB_STATE/fail/destructive-split" ]; then
    printf 'ALTER TABLE x DROP\n  COLUMN y;\n'
  elif [ -f "$STUB_STATE/fail/destructive" ] || { [ -f "$STUB_STATE/db/destructive" ] && grep -qx "$mname" "$STUB_STATE/db/destructive"; }; then
    printf 'ALTER TABLE x DROP COLUMN y;\n'
  else
    printf 'CREATE TABLE t(id int);\n'
  fi | sha256sum | cut -d' ' -f1
}

# Writes a strictly valid approval manifest covering the current pending
# fixture set. APPR_RELEASE/APPR_IMAGE override the binding for negative
# scenarios.
mk_approval() {
  local release_sha="${APPR_RELEASE:-$SHA}" api_image="${APPR_IMAGE:-$API_REF}"
  local m n=0 entries=""
  while IFS= read -r m; do
    [ -n "$m" ] || continue
    entries="${entries}$(hash_for "$m")  ${m}/migration.sql
"
    n=$((n+1))
  done < "$STUB_STATE/db/pending"
  {
    echo 'approval_version=1'
    echo "release_sha=${release_sha}"
    echo "api_image=${api_image}"
    echo 'approved_by=op.review@diga.lan'
    echo 'approved_at=2026-01-15T10:00:00Z'
    echo "migration_count=${n}"
    printf '%s' "$entries"
  } > /opt/marketplace/deploy/migration-approval.manifest
  chmod 600 /opt/marketplace/deploy/migration-approval.manifest
}

appr_success() { flag destructive; mk_approval; }
appr_wrong_release() { flag destructive; APPR_RELEASE=0000000000000000000000000000000000000000 mk_approval; }
appr_stale() { flag destructive; APPR_RELEASE=ffffffffffffffffffffffffffffffffffffffff mk_approval; }
appr_wrong_digest() { flag destructive; APPR_IMAGE="$OLD_API_REF" mk_approval; }
appr_changed_sql() { flag destructive; mk_approval; flag sqltamper; }
appr_additional() { flag destructive; mk_approval; printf '20261223000000_extra\n' >> "$STUB_STATE/db/pending"; }
appr_missing() {
  flag destructive; two_pending; mk_approval
  sed -i '/20261223000000_b\/migration\.sql/d' /opt/marketplace/deploy/migration-approval.manifest
  sed -i 's/^migration_count=2/migration_count=1/' /opt/marketplace/deploy/migration-approval.manifest
}
appr_tampered_file() { flag destructive; mk_approval; chmod 666 /opt/marketplace/deploy/migration-approval.manifest; }
no_release() { rm /opt/marketplace/deploy/release.env; }
no_apienv() { rm /opt/marketplace/deploy/api.env; }
symlink_env() { rm /opt/marketplace/deploy/api.env; ln -s /etc/hostname /opt/marketplace/deploy/api.env; }
world_writable() { chmod 666 /opt/marketplace/deploy/api.env; }
diga_owned() { chown -R diga:diga /opt/marketplace; }
diga_backups() { chown diga:diga /opt/marketplace/backups; }
bad_key() { sed -i 's/^API_IMAGE=/API_IMAGE_EXTRA=/' /opt/marketplace/deploy/release.env; }
bad_repo() { sed -i 's|spareparts-api@|spareparts-storefront@|' /opt/marketplace/deploy/release.env; }
dup_key() { echo "ADMIN_IMAGE=$ADMIN_REF" >> /opt/marketplace/deploy/release.env; }
short_sha() { sed -i 's/RELEASE_SHA=.*/RELEASE_SHA=0123456/' /opt/marketplace/deploy/release.env; }
empty_val() { sed -i 's|^API_IMAGE=.*|API_IMAGE=|' /opt/marketplace/deploy/release.env; }
fresh_install() { rm -f "$STUB_STATE"/containers/deploy-api-1 "$STUB_STATE"/containers/deploy-storefront-1 "$STUB_STATE"/containers/deploy-merchant-dashboard-1 "$STUB_STATE"/containers/deploy-platform-admin-1; flag nofp; }
two_pending() { printf '20261222120000_a\n20261223000000_b\n' > "$STUB_STATE/db/pending"; }
two_pending_one_bad() { two_pending; printf '20261223000000_b\n' > "$STUB_STATE/db/destructive"; }
no_pending() { rm -f "$STUB_STATE/db/pending"; }
empty_dir() { no_pending; flag lsempty; }
ls_fail() { no_pending; flag lsfail; }
slow_start() { printf '2' > "$STUB_STATE/counters/deploy-storefront-1" 2>/dev/null || { mkdir -p "$STUB_STATE/counters"; printf '2' > "$STUB_STATE/counters/deploy-storefront-1"; }; sed -i 's/|none$/|starting/' "$STUB_STATE/containers/deploy-storefront-1"; }
broken_prev() { prev_release; flag up:api; }
prev_release() {
  cat > /opt/marketplace/deploy/release.previous.env <<EOF
API_IMAGE=$OLD_API_REF
STOREFRONT_IMAGE=$OLD_SF_REF
MERCHANT_IMAGE=$OLD_MERCH_REF
ADMIN_IMAGE=$OLD_ADMIN_REF
RELEASE_SHA=unknown
EOF
  chmod 600 /opt/marketplace/deploy/release.previous.env
}

PASS=0; FAILN=0
expect() {
  local name="$1" want="$2"; shift 2
  reset_world
  "$@" >/dev/null 2>&1 || true
  bash "$SCRIPT" "$MODE" >/tmp/out.log 2>&1
  local rc=$?
  if [ "$rc" = "$want" ]; then PASS=$((PASS+1)); printf 'PASS %s (rc=%s)\n' "$name" "$rc";
  else FAILN=$((FAILN+1)); printf 'FAIL %s (rc=%s want %s)\n' "$name" "$rc" "$want"; tail -5 /tmp/out.log | sed 's/^/    /'; fi
}

echo '=== diga-deploy rehearsal ==='

MODE=--deploy
expect 'D01 successful upgrade over existing'     0 true
expect 'D02 fresh install (no containers)'        0 fresh_install
expect 'D03 missing api.env'                      1 no_apienv
expect 'D04 symlinked api.env'                    1 symlink_env
expect 'D05 world-writable api.env'               1 world_writable
expect 'D06 operator-owned tree'                  1 diga_owned
expect 'D07 missing release manifest'             1 no_release
expect 'D08 manifest unexpected key'              1 bad_key
expect 'D09 manifest repo/service mismatch'       1 bad_repo
expect 'D10 manifest duplicate key'               1 dup_key
expect 'D11 manifest empty value'                 1 empty_val
expect 'D12 manifest short SHA'                   1 short_sha
expect 'D13 pg_dump failure'                      1 flag pgdump
expect 'D14 isolated restore failure'             1 flag restore
expect 'D15 image pull failure'                   1 flag pull:spareparts-api
expect 'D16 digest evidence mismatch'             1 flag pull-alias
expect 'D17 destructive migration blocked'        1 flag destructive
expect 'D18 migration failure'                    1 flag migrate
expect 'D19 partial RLS failure'                  1 flag rls
expect 'D20 partial provisioning failure'         1 flag ops
expect 'D21 partial compose failure'              1 flag up:storefront
expect 'D22 storefront health check fails'        1 flag storefront
expect 'D23 readiness never ready'                1 flag ready
expect 'D24 anonymous search fails'               1 flag search
expect 'D25 media retrieval fails'                1 flag media
expect 'D26 checkout quote suspect'               1 flag quote
expect 'D27 failure-class api logs'               1 flag logs
expect 'D28 media volume unresolvable'            1 flag volume
expect 'D28b backup dir not root-owned'           1 diga_backups
expect 'D31 startup convergence polling'          0 slow_start
expect 'D32 post-deploy data loss detected'       1 flag dataloss
expect 'D33 two pending additive migrations'      0 two_pending
expect 'D34 destructive among additive blocked'   1 two_pending_one_bad
expect 'D35 empty migration SQL blocked'          1 flag sqlempty
expect 'D36 unreadable migration SQL blocked'     1 flag sqlfail
expect 'D37 migration discovery failure'          1 flag migrate-status
expect 'D38 no pending migrations'                0 no_pending
expect 'D39 partial restore detected'             1 flag restorepartial
expect 'D40 checkout policy env mismatch'         1 flag policy
expect 'D41 multiline DROP COLUMN blocked'        1 flag destructive-split
expect 'D42 empty migration dir blocked'          1 empty_dir
expect 'D43 migration dir unreadable blocked'     1 ls_fail
expect 'D44 db connectivity failure not fresh'    1 flag dbdown
expect 'D45 operator approval success'            0 appr_success
expect 'D46 approval wrong release rejected'      1 appr_wrong_release
expect 'D47 approval wrong digest rejected'       1 appr_wrong_digest
expect 'D48 approval changed SQL rejected'        1 appr_changed_sql
expect 'D49 approval additional migration'        1 appr_additional
expect 'D50 approval missing migration'           1 appr_missing
expect 'D51 absent approval still blocked'        1 flag destructive
expect 'D52 stale approval rejected'              1 appr_stale
expect 'D53 writable approval manifest rejected'  1 appr_tampered_file

MODE=--rollback
expect 'R01 successful compatible rollback'       0 prev_release
expect 'R02 missing rollback target'              1 true
expect 'R03 rollback to broken previous'          1 broken_prev

# repeated deployment of the same release
reset_world
bash "$SCRIPT" --deploy >/dev/null 2>&1
bash "$SCRIPT" --deploy >/tmp/out.log 2>&1
rc=$?
if [ "$rc" = "0" ]; then PASS=$((PASS+1)); echo "PASS D29 repeat same release"; else FAILN=$((FAILN+1)); echo "FAIL D29 repeat same release (rc=$rc)"; tail -5 /tmp/out.log | sed 's/^/    /'; fi

# upgrade over an existing active record: the NEW manifest must be what
# actually deploys (guards the RELEASE-array clobbering regression)
reset_world
cat > /opt/marketplace/deploy/release.active.env <<EOF
API_IMAGE=$OLD_API_REF
STOREFRONT_IMAGE=$OLD_SF_REF
MERCHANT_IMAGE=$OLD_MERCH_REF
ADMIN_IMAGE=$OLD_ADMIN_REF
RELEASE_SHA=ffffffffffffffffffffffffffffffffffffffff
EOF
chmod 600 /opt/marketplace/deploy/release.active.env
bash "$SCRIPT" --deploy >/tmp/out.log 2>&1
rc=$?
deployed=$(cut -d'|' -f1 "$STUB_STATE/containers/deploy-api-1" 2>/dev/null)
if [ "$rc" = "0" ] && [ "$deployed" = "$API_REF" ]; then
  PASS=$((PASS+1)); echo "PASS D30 upgrade over active record deploys new refs"
else
  FAILN=$((FAILN+1)); echo "FAIL D30 upgrade over active record (rc=$rc deployed=$deployed)"; tail -5 /tmp/out.log | sed 's/^/    /'
fi

# bad argument surface
bash "$SCRIPT" --evil >/dev/null 2>&1; [ "$?" = "2" ] && { PASS=$((PASS+1)); echo 'PASS A01 argument rejection'; } || { FAILN=$((FAILN+1)); echo 'FAIL A01 argument rejection'; }
bash "$SCRIPT" >/dev/null 2>&1; [ "$?" = "2" ] && { PASS=$((PASS+1)); echo 'PASS A02 missing argument'; } || { FAILN=$((FAILN+1)); echo 'FAIL A02 missing argument'; }
bash "$SCRIPT" --deploy extra >/dev/null 2>&1; [ "$?" = "2" ] && { PASS=$((PASS+1)); echo 'PASS A03 extra argument rejected'; } || { FAILN=$((FAILN+1)); echo 'FAIL A03 extra argument'; }

echo "=== $PASS passed, $FAILN failed ==="
[ "$FAILN" = "0" ]
