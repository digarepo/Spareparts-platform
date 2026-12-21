# DIGA deployment runbook

Canonical operator runbook for the DIGA staging server. DIGA is a LAN-first
Ubuntu Server host at `192.168.1.4`. Do not assume a public domain, router
port forwarding, public TLS, or live payment credentials.

Read the whole runbook once before typing commands. Work through the phases in
order. Do not skip verification output, and do not improvise manual database
privilege changes.

## Conventions and safety rules

- `«...»` marks a value the operator must replace.
- Configuration lives in `/opt/marketplace/deploy`. Operator tools and backups
  live in `/opt/marketplace`.
- Generated secrets use `openssl rand -hex 32` or stronger. Hex avoids URL,
  SQL, and shell quoting problems by construction. Do not weaken this.
- Actual `.env` and `api.env` files are secret-bearing local files. Never
  commit them, paste them into chat, or copy them into public storage.
- Application images are built externally by the GitHub release workflow.
  Never compile application images on DIGA.
- Prefer immutable GHCR digest references. Commit-SHA tags are acceptable for
  review, but mutable tags such as `latest` are not a deployment input.
- PostgreSQL search is the default lean provider. Elasticsearch stays off
  unless the optional `full` profile is deliberately enabled and separately
  indexed.
- The API runtime database user is `spareparts_app_login`. It must not be a
  superuser, table owner, or `BYPASSRLS` role.
- The migration/provisioning database user is powerful and is used only in
  short-lived provisioning containers. It is never the API runtime user.
- Migrations are forward-only. Application rollback and database recovery are
  different procedures.
- Manual `GRANT` statements are not a solution. Privileges come from canonical
  migrations, ordered RLS files, and `packages/db/ops/` provisioning files.

## How to read command blocks

Each phase states:

- **Where:** the machine and directory where commands run.
- **What:** what the command changes or verifies.
- **Expected:** output that indicates success.
- **Failure:** output that means stop and diagnose.
- **Repeat:** whether the command is safe to repeat.

Copy one block at a time. Values printed by commands are evidence; record them
in the deployment log. For this release candidate the provisioning evidence is
**60 Prisma migrations** and **55 ordered RLS files**. If a future release
changes those numbers, use the evidence from that release workflow instead.

## Release inputs

Obtain these values from the approved release evidence before touching DIGA:

```text
RELEASE_SHA=«full-release-commit-sha»
API_IMAGE=ghcr.io/digarepo/spareparts-api@sha256:«approved-api-digest»
STOREFRONT_IMAGE=ghcr.io/digarepo/spareparts-storefront@sha256:«approved-storefront-digest»
MERCHANT_IMAGE=ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:«approved-merchant-digest»
ADMIN_IMAGE=ghcr.io/digarepo/spareparts-platform-admin@sha256:«approved-admin-digest»
```

All four images must come from the same source commit. Missing digests,
mismatched commits, or mutable tags are stop conditions.

## 0. Publish release candidate images

This phase is normally performed by a maintainer with GitHub repository access,
not by the DIGA operator.

1. Open the repository **Actions** page.
2. Select **deploy-images**.
3. Run the workflow manually for the release-candidate ref with
   `push=true`.
4. Leave `extra_tag` empty unless a human-readable release alias was approved.
5. Wait for all four matrix jobs to pass.
6. Inspect or download the `release-evidence` artifact and record the four
   image digests.

- **Where:** GitHub web interface on a maintainer workstation.
- **What:** builds API, storefront, merchant dashboard, and platform admin for
  `linux/amd64` from one source commit. It verifies image architecture,
  verifies the API native module under Sandy Bridge CPU emulation, records
  digest/provenance/SBOM evidence, scans pushed images, and verifies package
  privacy.
- **Expected:** all jobs green; evidence contains four digests for the same
  source SHA.
- **Failure:** red workflow, missing digest, public package visibility, or a
  vulnerability-scan stop. Do not deploy.
- **Repeat:** safe to repeat. Immutable digests are content-addressed.

The workflow uses the repository `GITHUB_TOKEN` with only `contents:read` and
`packages:write`. No operator secret is embedded in CI.

## 1. Server prerequisites and preflight checks

```bash
# Run on DIGA. Prints Docker client/server versions.
docker version

# Run on DIGA. Prints machine architecture.
uname -m

# Run on DIGA. Shows CPU model, architecture, and flags.
lscpu | grep -E 'Model name|Architecture|Flags' | head -5

# Run on DIGA. Shows free disk and memory.
df -h /
free -h

# Run on DIGA. Shows clock synchronization.
timedatectl 2>/dev/null || date -u
```

- **Where:** SSH session on DIGA.
- **What:** confirms Docker, CPU architecture, memory, disk, and clock.
- **Expected:** Docker works, architecture is `x86_64`, at least 10 GB free
  disk for initial staging, and the clock is correct.
- **Failure:** missing Docker, non-`x86_64` architecture, low disk, or wrong
  clock. Stop and fix the host first.
- **Repeat:** safe to repeat.

Create the directory layout:

```bash
# Run on DIGA as the deployment user. Creates config, tool, image and backup locations.
sudo mkdir -p /opt/marketplace/deploy /opt/marketplace/backups /opt/marketplace/images
sudo chown -R "$USER:$USER" /opt/marketplace
chmod 755 /opt/marketplace /opt/marketplace/deploy
```

- **Expected:** no error; directories exist.
- **Failure:** permission denied. Use the correct deployment user or sudo.
- **Repeat:** safe to repeat.

## 2. Authenticate to private GHCR

GitHub Packages currently supports authentication to the container registry
with a personal access token (classic). A fine-grained PAT is not the working
mechanism for GHCR pulls. Create a classic PAT in GitHub with exactly the
`read:packages` scope, a short expiration, and no `repo`, write, delete, or
admin scope. Store it in a password manager. Do not paste it into chat or this
file.

```bash
# Run on DIGA. Paste the token at the hidden prompt, then press Enter.
read -s -r GHCR_TOKEN

# Run on DIGA. Authenticates Docker without putting the token in shell history.
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u «github-username» --password-stdin

# Run on DIGA. Removes the shell variable after login.
unset GHCR_TOKEN
```

- **Where:** DIGA.
- **What:** authorizes Docker to pull private GHCR packages.
- **Expected:** `Login Succeeded`.
- **Failure:** `unauthorized`, wrong username, expired token, or missing
  package permission. Stop. Do not make packages public as a workaround.
- **Repeat:** safe to repeat when rotating or replacing the token.

## 3. Transfer required deployment files

```bash
# Run on the maintainer workstation from the repository root.
scp deploy/docker-compose.deploy.yml deploy/Caddyfile \
  «diga-user»@«diga-host»:/opt/marketplace/deploy/

scp tooling/validate-deploy-env.mjs tooling/deploy-smoke.mjs \
  tooling/bootstrap-platform-admin.mjs tooling/seed-bench-catalog.mjs \
  tooling/bench-deploy.mjs tooling/verify-media-storage.mjs \
  «diga-user»@«diga-host»:/opt/marketplace/
```

Verify placement on DIGA:

```bash
# Run on DIGA. Lists transferred files.
ls -l /opt/marketplace/deploy/docker-compose.deploy.yml \
  /opt/marketplace/deploy/Caddyfile \
  /opt/marketplace/validate-deploy-env.mjs \
  /opt/marketplace/deploy-smoke.mjs \
  /opt/marketplace/bootstrap-platform-admin.mjs \
  /opt/marketplace/seed-bench-catalog.mjs \
  /opt/marketplace/bench-deploy.mjs \
  /opt/marketplace/verify-media-storage.mjs
```

- **Where:** copy from the maintainer workstation; verify on DIGA.
- **What:** transfers only operationally required files.
- **Expected:** all eight files exist and are nonzero.
- **Failure:** host unreachable, permission denied, missing file, or zero-byte
  file. Recopy before continuing.
- **Repeat:** safe to repeat; files are overwritten with the same source.

Do not copy a local `.env`, `api.env`, backup, media archive, `node_modules`,
or Docker build context to DIGA.

## 4. Generate secure environment files on DIGA

### 4.1 Create `deploy/.env`

Replace digest placeholders with the approved release evidence. `BIND_ADDRESS`
pins published ports to the permanent LAN interface. Do not delete it.

```bash
# Run on DIGA. Creates the Compose environment file with fresh hex secrets.
cd /opt/marketplace/deploy
cat > .env <<EOF
API_HOST=api.diga.lan
STOREFRONT_HOST=shop.diga.lan
MERCHANT_HOST=merchant.diga.lan
ADMIN_HOST=admin.diga.lan
TLS_EMAIL=
BIND_ADDRESS=192.168.1.4
HTTP_PORT=80
HTTPS_PORT=443
API_IMAGE=ghcr.io/digarepo/spareparts-api@sha256:«approved-api-digest»
STOREFRONT_IMAGE=ghcr.io/digarepo/spareparts-storefront@sha256:«approved-storefront-digest»
MERCHANT_IMAGE=ghcr.io/digarepo/spareparts-merchant-dashboard@sha256:«approved-merchant-digest»
ADMIN_IMAGE=ghcr.io/digarepo/spareparts-platform-admin@sha256:«approved-admin-digest»
POSTGRES_USER=spareparts
POSTGRES_PASSWORD=$(openssl rand -hex 32)
POSTGRES_DB=spareparts_staging
APP_DB_USER=spareparts_app_login
APP_DB_PASSWORD=$(openssl rand -hex 32)
SEARCH_PROVIDER=postgres
API_MEMORY_LIMIT=768M
DB_MEMORY_LIMIT=2G
ELASTIC_HEAP=768m
EOF
chmod 600 .env
```

Record the generated database secrets in a password manager now. They remain
readable in `.env`, but the shell transcript is not a secret store.

### 4.2 Create `deploy/api.env`

```bash
# Run on DIGA. Creates API runtime configuration and secrets.
cd /opt/marketplace/deploy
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
CHECKOUT_PRICE_TAX_TREATMENT=inclusive
CHECKOUT_VAT_RATE=0.15
CHECKOUT_SHIPPING_FLAT_AMOUNT=50.00
CHECKOUT_SHIPPING_FREE_THRESHOLD=2000.00
PAYMENT_PROVIDER_DRIVER=disabled
EOF
chmod 600 api.env
```

Checkout financial values in this example reproduce only the staging acceptance fixture. They are not final production tax or shipping policy and must be reviewed deliberately before production-use decisions.

Payment modes: `PAYMENT_PROVIDER_DRIVER` accepts three explicit values.

- `disabled` — recommended for initial LAN staging before Chapa/Telebirr
  integration. No provider credentials are required. Every online payment
  operation (initiation, sessions, webhooks, verification, reconciliation)
  fails closed with a service-unavailable response; retained provider
  credentials cannot enable processing. Cash on delivery checkout remains
  fully functional and storefront online payment options are not selectable.
- `chapa` — required for DEP156 payment validation. Add
  `CHAPA_ENVIRONMENT=test`, `CHAPA_PRIVATE_KEY=«CHAPA_TEST_key_from_controlled_secret_store»`,
  and `CHAPA_WEBHOOK_SECRET=$(openssl rand -hex 32)`.
- `telebirr` — real Telebirr provider; requires the full `TELEBIRR_*`
  credential set documented in `api.env.example` and a publicly reachable
  notify URL (not usable on LAN-only staging).

The production-shaped API intentionally fails closed without an explicit
registered driver, and the fake `sandbox` driver is refused in production.
Do not invent credentials and do not use live credentials.

`MAIL_PROVIDER=log` records mail without delivery. That is acceptable for the
first LAN deployment because the first platform invitation link is printed
directly by the bootstrap tool. Later staff invitation delivery either needs a
controlled mail provider or an operator procedure for reading notification
records.

### 4.3 Validate the files

```bash
# Run on DIGA. Validates the pair of environment files.
cd /opt/marketplace
node validate-deploy-env.mjs \
  --env /opt/marketplace/deploy/.env \
  --api-env /opt/marketplace/deploy/api.env
```

- **Where:** DIGA.
- **What:** creates and validates local secret-bearing configuration.
- **Expected:** `deployment env valid`; both files have mode `600`.
- **Failure:** missing key, short secret, same database secret for both
  principals, unresolved digest placeholder, invalid payment configuration, or
  CORS hostname mismatch. Stop and correct the files.
- **Repeat:** generation is safe only before first startup. After database
  initialization, do not casually regenerate database passwords because the
  database role passwords would no longer match. Validation itself is always
  safe to repeat.

## 5. Storage and disk-space checks

```bash
# Run on DIGA. Confirms space for images, volumes and backups.
df -h / /var/lib/docker

# Run on DIGA. Shows current Docker disk use.
docker system df
```

- **Where:** DIGA.
- **What:** verifies free disk before pulling.
- **Expected:** at least 10 GB free for initial staging; more for backups and
  benchmark catalogs.
- **Failure:** insufficient space. Stop. Do not delete database volumes or the
  only backup to make room.
- **Repeat:** safe to repeat.

## 6. Pull approved images

```bash
# Run on DIGA. Pulls immutable application images and infrastructure images.
cd /opt/marketplace/deploy
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE pull api storefront merchant-dashboard platform-admin caddy db redis
```

Verify architecture and provisioning artifacts:

```bash
# Run on DIGA. Prints image architectures.
cd /opt/marketplace/deploy
set -a; . ./.env; set +a
for image in "$API_IMAGE" "$STOREFRONT_IMAGE" "$MERCHANT_IMAGE" "$ADMIN_IMAGE"; do
  printf '%s ' "$image"
  docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}'
done

# Run on DIGA. Verifies migration, RLS and ops artifacts inside the API image.
docker run --rm --entrypoint sh "$API_IMAGE" -c \
  'ls /app/packages/db/prisma.config.ts /app/packages/db/ops/runtime-login-role.sql /app/packages/db/ops/reference-data.sql /app/packages/db/ops/platform-staff-roles.sql /app/packages/db/ops/tenant-staff-roles.sql >/dev/null && echo PROVISIONING-ARTIFACTS-OK; echo migrations=$(ls -d /app/packages/db/prisma/migrations/2* 2>/dev/null | wc -l) rls=$(ls /app/packages/db/rls/[0-9]*.sql 2>/dev/null | wc -l)'
```

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** downloads release images and verifies architecture/artifacts.
- **Expected:** all four application images are `linux/amd64`;
  `PROVISIONING-ARTIFACTS-OK`; this candidate reports `migrations=56 rls=53`.
- **Failure:** pull denied, wrong architecture, missing artifact, or mismatch
  with release evidence. Stop.
- **Repeat:** safe to repeat.

## 7. Start database infrastructure

```bash
# Run on DIGA. Starts PostgreSQL only.
cd /opt/marketplace/deploy
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE up -d db

# Run on DIGA. Shows database health.
$COMPOSE ps db
```

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** initializes the PostgreSQL data volume on first run.
- **Expected:** db is running and healthy within about 30 seconds.
- **Failure:** unhealthy container or initialization/authentication errors in
  `$COMPOSE logs db`. Stop.
- **Repeat:** safe to repeat. PostgreSQL does not overwrite an existing
  populated volume.

PostgreSQL and Redis intentionally have no host-published ports. Redis starts
with the application stack later.

## 8. Apply migrations and ordered RLS provisioning

Set shell variables and a helper for this SSH session. Do not print or save
`PROV` outside the session.

```bash
# Run on DIGA. Loads environment values and defines the provisioning helper.
cd /opt/marketplace/deploy
set -a; . ./.env; set +a
NET=deploy_internal
PROV="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}"

docker network inspect "$NET" >/dev/null && echo "network $NET present"

runprov() {
  docker run --rm -i --network "$NET" \
    -e DATABASE_URL="$PROV" \
    --entrypoint sh "$API_IMAGE" -c "$1"
}
```

Apply migrations:

```bash
# Run on DIGA. Applies all unapplied Prisma migrations.
runprov "cd /app/packages/db && node /app/node_modules/prisma/build/index.js migrate deploy"
```

Apply the ordered RLS files:

```bash
# Run on DIGA. Applies files 001 through the final ordered RLS file in order.
runprov "cd /app/packages/db && for f in rls/[0-9]*.sql; do echo \"RLS \$f\"; DATABASE_URL=\"\$DATABASE_URL\" node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --file \"\$f\" || exit 1; done; echo RLS-OK"
```

Verify provisioning counts with `psql`, not merely CLI success messages:

```bash
# Run on DIGA. Counts applied migrations.
cd /opt/marketplace/deploy
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  'select count(*) as migrations from _prisma_migrations where finished_at is not null;'

# Run on DIGA. Counts active RLS policies.
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  'select count(*) as policies from pg_policies;'
```

- **Where:** DIGA, `/opt/marketplace/deploy`; provisioning executes in a
  short-lived API-image container on the internal network.
- **What:** creates schema, enables/forces RLS, adds policies, and installs
  pre-auth bootstrap functions in canonical order.
- **Expected:** migrations complete; RLS phase ends with `RLS-OK`; this
  candidate has 56 applied migrations and approximately 280 active policies.
- **Failure:** SQL error, missing file, wrong count, or connection failure.
  Preserve the exact error and stop. Do not manually patch tables.
- **Repeat:** migration deploy is safe to repeat. The ordered RLS files are
  designed to be re-appliable, but repeat the complete ordered phase rather
  than skipping ahead after a failure.

## 9. Create and verify the restricted runtime role

Create or update the runtime login role using the current hex password from
`.env`:

```bash
# Run on DIGA. Applies the canonical runtime-role SQL.
cd /opt/marketplace/deploy
set -a; . ./.env; set +a
NET=deploy_internal
PROV="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}"
docker run --rm -i --network "$NET" \
  -e DATABASE_URL="$PROV" \
  --entrypoint sh "$API_IMAGE" -c \
  "cd /app/packages/db && sed \"s|:'app_db_password'|'${APP_DB_PASSWORD}'|g\" ops/runtime-login-role.sql | node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --stdin"
```

Verify role posture and critical grants:

```bash
# Run on DIGA. Verifies the login role is neither superuser nor RLS-bypassing.
cd /opt/marketplace/deploy
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "select rolsuper, rolbypassrls from pg_roles where rolname = 'spareparts_app_login';"

# Run on DIGA. Verifies application group membership.
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "select pg_has_role('spareparts_app_login','spareparts_app','member') as member_of_app_group;"

# Run on DIGA. Verifies product-media least-privilege grants.
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "select table_name, string_agg(privilege_type, ',' order by privilege_type) as privileges from information_schema.role_table_grants where grantee='spareparts_app' and table_name in ('media_assets','product_media') group by table_name order by table_name;"
```

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** creates the least-privileged login role and grants membership in
  the application group role.
- **Expected:** `rolsuper=f`, `rolbypassrls=f`, `member_of_app_group=t`;
  `media_assets` has `INSERT,SELECT,UPDATE`; `product_media` has
  `DELETE,INSERT,SELECT,UPDATE`.
- **Failure:** missing role, true superuser/BYPASSRLS flags, missing group
  membership, or absent media grants. Stop and investigate canonical
  provisioning order.
- **Repeat:** safe to repeat. The SQL is re-appliable and updates the role
  password to the current `.env` value.

## 10. Provision reference data and role taxonomies

```bash
# Run on DIGA. Applies canonical operational reference SQL.
cd /opt/marketplace/deploy
runprov "cd /app/packages/db && DATABASE_URL=\"\$DATABASE_URL\" node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --file ops/reference-data.sql"
runprov "cd /app/packages/db && DATABASE_URL=\"\$DATABASE_URL\" node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --file ops/platform-staff-roles.sql"
runprov "cd /app/packages/db && DATABASE_URL=\"\$DATABASE_URL\" node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --file ops/tenant-staff-roles.sql"

# Run on DIGA. Verifies reference status rows.
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "select 'product' as kind, count(*) from \"ProductStatus\" union all select 'cart', count(*) from \"CartStatus\" union all select 'order', count(*) from \"OrderStatus\" order by kind;"

# Run on DIGA. Verifies the IAM permission catalog and role grant matrix.
# Expected: platform=22 permissions, tenant=17; grant counts below.
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "select \"scopeCode\", count(*) from \"Permission\" group by 1 order by 1;" \
  -c "select \"roleCode\", count(*) as grants from \"RolePermission\" group by 1 order by 1;"

# Expected grant counts:
#   platform_admin=22  platform_auditor=16  platform_operations=12
#   platform_security_admin=8  platform_support=10
#   tenant_admin=17  tenant_catalog_manager=7  tenant_finance=6
#   tenant_inventory_manager=7  tenant_operations=10  tenant_owner=17

# Run on DIGA. Verifies the canonical platform matrix is complete (0 rows).
$COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "select rp.* from \"RolePermission\" rp left join \"Permission\" p on p.code=rp.\"permissionCode\" and p.\"scopeCode\"=rp.\"permissionScopeCode\" where p.code is null;"
```

If a new SSH session was opened, rerun the variable and `runprov` definition
block from phase 8 before these commands.

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** provisions product/cart/order statuses plus platform and tenant
  role taxonomies. These are operational reference rows, not development seed
  data.
- **Expected:** SQL scripts complete; status counts are product `3`, cart `5`,
  and order `6` (ordering in the output may be alphabetical). Permission
  catalog shows `platform=22`, `tenant=17`; role grant counts match the table
  above (platform_admin `22`); the orphan-grant query returns `0` rows.
  `platform-staff-roles.sql` fails transactionally and reports the missing
  codes if the catalog or matrix cannot be established — do not proceed past
  a failure.
- **Failure:** missing statuses or roles, wrong permission/grant counts, or
  orphaned RolePermission rows. Stop before bootstrap.
- **Repeat:** safe to repeat; the files are idempotent/re-appliable.
- **Image-version caveat:** `runprov` executes the ops files baked into the
  deployed API image, so they are exactly the revision that image was built
  from. When remediating an already-deployed database with a corrected
  provisioning file, never use `runprov` for that file; apply the reviewed
  copy directly through the PostgreSQL container as documented in section
  18.5. Rebuilding or redeploying the API image is not required for IAM
  taxonomy remediation.

## 11. Bootstrap platform and tenant access

### 11.1 First platform administrator

The first platform administrator cannot be created through the admin UI because
no administrator exists yet. Use the canonical exceptional bootstrap tool. It
creates no password. It creates the platform account, assigns `platform_admin`,
records a governance event, and prints a normal single-use staff invitation
link.

```bash
# Run on DIGA. Replace the email before running.
cd /opt/marketplace/deploy
set -a; . ./.env; set +a
NET=deploy_internal
PROV="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}"
docker run --rm -i --network "$NET" \
  -e BOOTSTRAP_DATABASE_URL="$PROV" \
  -e BOOTSTRAP_PLATFORM_EMAIL='«platform-admin-email»' \
  -e PLATFORM_ADMIN_URL='https://admin.diga.lan' \
  -e BOOTSTRAP_CONFIRM='BOOTSTRAP_PLATFORM_ADMIN' \
  -v /opt/marketplace/bootstrap-platform-admin.mjs:/app/bootstrap-platform-admin.mjs:ro \
  --entrypoint node "$API_IMAGE" /app/bootstrap-platform-admin.mjs
```

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** performs one exceptional access-governance bootstrap through the
  privileged provisioning connection.
- **Expected:** `platform administrator bootstrap created`, an account id, a
  correlation id, and one invitation URL.
- **Failure:** missing `platform_admin` role means phase 10 was incomplete.
  `platform accounts already exist` means the tool correctly refused a second
  bootstrap. Stop; do not bypass it.
- **Repeat:** deliberately not repeatable after a platform account exists. If
  it fails before printing the invitation, correct the cause and run it again.
  If the printed token expires or is lost, use the governed staff invitation
  flow after signing in, or a separately approved break-glass procedure.

Copy the invitation URL once into a password manager or private operator note.
Do not store it in a shared transcript. Open it from a LAN client, set the
administrator password, complete the forced staff profile, and complete the
mandatory TOTP MFA enrollment.

### 11.2 First tenant and owner

Use normal product flows rather than SQL:

1. On a LAN client, open `https://merchant.diga.lan/register`.
2. Register the first merchant tenant and owner. The owner chooses their own
   password.
3. Sign in to `https://admin.diga.lan` as the platform administrator.
4. Open the tenant registry, review the pending tenant, and approve/activate
   it through the governed admin action.
5. Sign in to `https://merchant.diga.lan` as the tenant owner and complete any
   required profile/compliance data.

- **Where:** LAN client browser.
- **What:** exercises the real pre-auth tenant bootstrap function and governed
  platform approval boundary.
- **Expected:** registration succeeds, the tenant starts pending, platform
  approval succeeds, and the tenant owner can use the merchant dashboard.
- **Failure:** duplicate email conflict, missing tenant, or inability to
  approve. Inspect API logs. Do not mutate tenant lifecycle rows with SQL.
- **Repeat:** registration can be repeated with a different email. Additional
  tenant staff must be invited through the merchant dashboard staff surface.

## 12. Start the application stack

```bash
# Run on DIGA. Starts api, redis, web apps and Caddy.
cd /opt/marketplace/deploy
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE up -d

# Run on DIGA. Shows service state and health.
$COMPOSE ps

# Run on DIGA. Checks API readiness through the internal container network.
set -a; . ./.env; set +a
docker run --rm --network deploy_edge \
  --entrypoint node "$API_IMAGE" -e \
  "fetch('http://api:3000/health/ready').then(async r=>{console.log('status',r.status); console.log(await r.text()); process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})"
```

Useful targeted logs:

```bash
# Run on DIGA. Prints recent API, Caddy or database logs.
$COMPOSE logs --tail=200 api
$COMPOSE logs --tail=100 caddy
$COMPOSE logs --tail=100 db
```

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** starts the lean-profile application stack. Elasticsearch does not
  start because the `full` profile is not enabled.
- **Expected:** services running; db healthy; readiness returns HTTP 200 JSON
  with PostgreSQL and Redis checks OK; logs contain no credential material,
  `permission denied`, missing RLS-context error, or recurring search provider
  execution failure.
- **Failure:** container exits, readiness non-200, or repeated restart. Inspect
  service-specific logs before changing configuration.
- **Repeat:** safe to repeat after configuration corrections.

### 12.1 Verify media storage as the runtime user

The filesystem media adapter backs both merchant product media and private
tenant compliance documents. A root-owned or missing volume mountpoint makes
every binary upload fail while metadata rows still record, leaving permanent
`pending_upload` rows. Verify real write capability before merchants onboard.

```bash
# Run on DIGA. Deployment preflight: real create/read/delete as uid 999,
# ownership conformance, free space, optional recreation persistence proof.
cd /opt/marketplace
node tooling/verify-media-storage.mjs --compose-dir /opt/marketplace/deploy

# Optional one-time proof that objects survive api container recreation.
node tooling/verify-media-storage.mjs --compose-dir /opt/marketplace/deploy --recreate-test
```

- **Where:** DIGA, `/opt/marketplace`.
- **What:** runs CRUD probes inside the running api container with the exact
  production runtime identity, checks mountpoint ownership against the stable
  uid/gid 999 contract, and reports free space.
- **Expected:** every check passes with a `✓`; readiness JSON also reports
  `storage` `ok` (a write-free continuous signal).
- **Failure:** ownership mismatch or CRUD failure. Volumes created by current
  images never require repair; only volumes initialized by pre-fix images
  need the one-time legacy repair below. Stop before merchant onboarding.
- **Repeat:** safe to repeat; probes are bounded and self-cleaning.

#### Legacy volume repair (one-time, pre-fix volumes only)

Volumes first initialized by images without the ownership fix are root-owned.
Repair exactly once — never as a recurring deployment step, never with
world-writable permissions:

```bash
# Run on DIGA. One-time ownership repair for pre-fix mediadata volumes.
cd /opt/marketplace/deploy
docker run --rm --user root \
  -v deploy_mediadata:/var/lib/spareparts/media \
  --entrypoint sh "$API_IMAGE" -c \
  'chown 999:999 /var/lib/spareparts/media && chmod 700 /var/lib/spareparts/media'

# Re-run the preflight; it must pass before proceeding.
node /opt/marketplace/tooling/verify-media-storage.mjs --compose-dir /opt/marketplace/deploy
```

`set -a; . ./.env; set +a` must run first so `$API_IMAGE` resolves. The repair
uses the already-pulled release image as root once, changes only the
mountpoint directory ownership/mode, and exits — no recursive chown of
existing object trees, no persistent privilege, no broad permissions.

## 13. Install the Caddy internal root CA on clients

Caddy uses `tls internal` for the LAN-first deployment. Each client device that
needs warning-free HTTPS must trust the local root certificate. This does not
require public DNS or router port forwarding.

Export the public root certificate on DIGA:

```bash
# Run on DIGA. Exports the public root certificate.
cd /opt/marketplace/deploy
docker compose --env-file .env -f docker-compose.deploy.yml exec -T caddy \
  cat /data/caddy/pki/authorities/local/root.crt > /opt/marketplace/caddy-root.crt
chmod 644 /opt/marketplace/caddy-root.crt
ls -l /opt/marketplace/caddy-root.crt
```

Copy it to a trusted client:

```bash
# Run on a trusted client device. Copies only the public root certificate.
scp «diga-user»@«diga-host»:/opt/marketplace/caddy-root.crt ./caddy-root.crt
```

Install it into the client trust store:

```bash
# macOS client example. Requires the user's local admin password.
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain ./caddy-root.crt

# Ubuntu/Debian client example.
sudo cp ./caddy-root.crt /usr/local/share/ca-certificates/diga-local.crt
sudo update-ca-certificates
```

- **Where:** export on DIGA; installation on each client device.
- **What:** makes LAN HTTPS names trusted by client devices.
- **Expected:** no browser certificate warning after installation and any
  required browser restart.
- **Failure:** warning remains, wrong certificate, or missing root file. Do not
  bypass warnings permanently; fix trust distribution.
- **Repeat:** safe to repeat. Reinstall only when the CA rotates.

Windows and mobile devices require their own trust-store procedures. Record
which devices were trusted.

## 14. Verify LAN access and port isolation

Configure LAN DNS or client hosts-file entries using the server's permanent LAN
address:

```text
192.168.1.4 shop.diga.lan merchant.diga.lan admin.diga.lan api.diga.lan
```

On DIGA itself, use the same LAN address if local smoke tests need name
resolution. Do not use `127.0.0.1` when `BIND_ADDRESS=192.168.1.4`, because
Caddy is not bound to loopback.

```bash
# Run on a LAN client. Verifies HTTPS surfaces through Caddy.
curl -fsS -o /dev/null -w 'storefront %{http_code}\n' https://shop.diga.lan/
curl -fsS -o /dev/null -w 'merchant %{http_code}\n' https://merchant.diga.lan/
curl -fsS -o /dev/null -w 'admin %{http_code}\n' https://admin.diga.lan/
curl -fsS https://api.diga.lan/health/ready
```

Verify port isolation:

```bash
# Run on a LAN client. These infrastructure connections must fail.
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/5432' && echo 'FAIL: db exposed' || echo 'db isolated: OK'
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/6379' && echo 'FAIL: redis exposed' || echo 'redis isolated: OK'
timeout 3 bash -c 'cat < /dev/null > /dev/tcp/192.168.1.4/9200' && echo 'FAIL: elastic exposed' || echo 'elastic isolated/absent: OK'
```

Check interface binding on DIGA:

```bash
# Run on DIGA. Published ports must be bound to the LAN interface only.
sudo ss -tlnp | grep -E ':(80|443)\s'

# Run on DIGA. There must be no IPv6 Caddy listener.
sudo ss -tlnp 2>/dev/null | grep -E '\[?::\]?:(80|443)' && echo 'FAIL: IPv6 exposure' || echo 'no IPv6 listener: OK'
```

- **Where:** surface checks on a LAN client; binding checks on DIGA.
- **What:** verifies reverse-proxy access and confirms PostgreSQL, Redis,
  Elasticsearch, and the API container are not directly host-published.
- **Expected:** web surfaces and readiness return 200; infrastructure port
  probes fail; only `192.168.1.4:80` and `192.168.1.4:443` are listening.
- **Failure:** connection refused on application surfaces, certificate error
  after CA installation, direct infrastructure binding, `0.0.0.0` binding, or
  IPv6 exposure. Stop and correct network configuration.
- **Repeat:** safe to repeat.

Router-side manual check: confirm UPnP is disabled and no router port
forwarding exists for DIGA. Neither Docker nor Caddy performs UPnP/NAT-PMP
mapping in these images, so this is a one-time network evidence check.

## 15. Application smoke tests

Copy the root certificate for Node's separate CA store:

```bash
# Run on DIGA. Copies the public CA for Node smoke tests.
cp /opt/marketplace/caddy-root.crt /opt/marketplace/diga-ca.pem
chmod 644 /opt/marketplace/diga-ca.pem
```

Run automated smoke checks:

```bash
# Run on DIGA. Verifies web surfaces, SPA fallback, readiness and direct API search path.
NODE_EXTRA_CA_CERTS=/opt/marketplace/diga-ca.pem node /opt/marketplace/deploy-smoke.mjs \
  --api https://api.diga.lan \
  --storefront https://shop.diga.lan \
  --merchant https://merchant.diga.lan \
  --admin https://admin.diga.lan
```

Inspect recent API logs for the corrected failure classes:

```bash
# Run on DIGA. Checks recent API logs for security/provisioning failures.
cd /opt/marketplace/deploy
if docker compose --env-file .env -f docker-compose.deploy.yml logs --since=15m api 2>&1 \
  | grep -E 'permission denied for table|withRlsTransaction requires|Search provider execution failed'; then
  echo 'unexpected API errors found; stop and investigate'
else
  echo 'no unexpected permission, RLS context, or search-provider errors in recent API logs'
fi
```

Perform browser smoke tests with the accounts created in phase 11:

1. Storefront anonymous home, catalog, product detail, fitment, cart, and
   checkout using a non-production fixture product.
2. Customer registration/sign-in and account/cart behavior.
3. Merchant owner sign-in, catalog/product/media management, and staff surface.
4. Platform administrator sign-in, tenant registry, staff governance, search
   governance read surface, and audit explorer.
5. Confirm draft/pending products are absent from anonymous search and catalog
   but visible only to authorized merchant/platform contexts.

- **Where:** automated smoke on DIGA; browser smoke on a LAN client.
- **What:** validates real HTTP paths through Caddy and the direct API
  hostname. Direct API paths are `/search` and `/catalog/products`, not
  `/api/search` or `/api/catalog/products`.
- **Expected:** `all smoke checks passed`; no permission, missing-context, or
  provider-execution log failures; tenant isolation is preserved.
- **Failure:** any smoke failure, cross-tenant data, draft data in anonymous
  results, or media permission error. Stop and preserve logs.
- **Repeat:** safe to repeat. Checkout smoke creates non-production orders; use
  clearly marked fixture data and do not test live payment credentials.

At initial bootstrap there may be no products. Create one small non-production
catalog item and media asset as the merchant owner before expecting non-empty
search/media results. Empty results are not by themselves a failure if no
approved inventory exists.

## 16. Resource measurements and DEP155 benchmarks

DEP155 requires measurements on actual DIGA hardware. CI and laptop results are
not substitutes.

### 16.1 Optional synthetic catalog generation

Synthetic catalog generation writes large test data into staging. Use it only
when DEP155 measurement is explicitly being performed. It is not part of a
minimal smoke deployment.

```bash
# Run on DIGA. Seeds 10k synthetic products for an existing tenant.
cd /opt/marketplace/deploy
set -a; . ./.env; set +a
NET=deploy_internal
PROV="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}"
docker run --rm -i --network "$NET" \
  -e DATABASE_URL="$PROV" \
  -e BENCH_TENANT_ID='«tenant-ulid»' \
  -v /opt/marketplace/seed-bench-catalog.mjs:/app/seed-bench-catalog.mjs:ro \
  --entrypoint node "$API_IMAGE" /app/seed-bench-catalog.mjs --products 10000 --batch 500
```

- **Expected:** progress output ending with the inserted product count.
- **Failure:** no tenant exists, missing taxonomy/vehicle reference data, or a
  SQL error. Stop; do not benchmark against production-shaped real data.
- **Repeat:** not casually repeatable. Rerunning adds another synthetic batch
  and consumes significant disk. Use the 50k variant only when explicitly
  required and disk headroom is verified.

### 16.2 Latency and resource capture

```bash
# Run on DIGA. Measures direct API search latency and throughput over the LAN.
cd /opt/marketplace
BENCH_API_URL=https://api.diga.lan NODE_EXTRA_CA_CERTS=./diga-ca.pem \
  node bench-deploy.mjs --scenario search --concurrency 10 --duration 30 --tag diga-10k-search

# Run on DIGA. Captures container CPU/memory after the benchmark.
docker stats --no-stream --format json >> bench-resources.jsonl
```

- **Where:** DIGA, `/opt/marketplace`.
- **What:** records request latency, throughput, error rate, and container
  resources.
- **Expected:** low error rate, stable latency, evidence appended to
  `bench-results.jsonl` and `bench-resources.jsonl`.
- **Failure:** systematic nonzero errors, container restarts, memory pressure,
  or inability to reach the API. Record failure evidence rather than hiding it.
- **Repeat:** safe to repeat for measurement, but allow the system to return to
  idle between runs and use a distinct `--tag` each time.

## 17. Backup creation and off-box transfer

Create timestamped backup artifacts:

```bash
# Run on DIGA. Backs up PostgreSQL, media and Redis data files.
cd /opt/marketplace/deploy
set -a; . ./.env; set +a
mkdir -p /opt/marketplace/backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"

$COMPOSE exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" \
  > "/opt/marketplace/backups/pg-${stamp}.dump"

docker run --rm -v deploy_mediadata:/media:ro \
  -v /opt/marketplace/backups:/backup alpine:3.21 \
  tar -C /media -czf "/backup/media-${stamp}.tar.gz" .

$COMPOSE exec -T redis redis-cli SAVE
docker run --rm -v deploy_redisdata:/redis:ro \
  -v /opt/marketplace/backups:/backup alpine:3.21 \
  tar -C /redis -czf "/backup/redis-${stamp}.tar.gz" .

ls -lh "/opt/marketplace/backups/pg-${stamp}.dump" \
  "/opt/marketplace/backups/media-${stamp}.tar.gz" \
  "/opt/marketplace/backups/redis-${stamp}.tar.gz"
printf '%s\n' "$stamp" > /opt/marketplace/backups/latest-stamp.txt
```

Copy the backup off the server:

```bash
# Run on the maintainer workstation. Copies the backup set off DIGA.
stamp=$(ssh «diga-user»@«diga-host» 'cat /opt/marketplace/backups/latest-stamp.txt')
mkdir -p ./diga-backups
scp "«diga-user»@«diga-host»:/opt/marketplace/backups/pg-${stamp}.dump" ./diga-backups/
scp "«diga-user»@«diga-host»:/opt/marketplace/backups/media-${stamp}.tar.gz" ./diga-backups/
scp "«diga-user»@«diga-host»:/opt/marketplace/backups/redis-${stamp}.tar.gz" ./diga-backups/
ls -lh "./diga-backups/pg-${stamp}.dump" \
  "./diga-backups/media-${stamp}.tar.gz" \
  "./diga-backups/redis-${stamp}.tar.gz"
```

- **Where:** backup creation on DIGA; off-box copy on the maintainer
  workstation.
- **What:** captures PostgreSQL in custom format, the persistent media volume,
  and Redis data after a synchronous `SAVE`.
- **Expected:** three nonzero files exist on DIGA and on a different machine.
  Record the stamp in the deployment log.
- **Failure:** zero-byte file, command error, missing archive, or only a
  same-disk copy. A same-disk copy is not disaster recovery.
- **Repeat:** safe to repeat with a new timestamp. Do not overwrite the only
  known-good backup.

Redis backup restoration needs a controlled procedure because idempotency and
security counters are correctness-sensitive. Do not restore Redis casually while
traffic is active.

## 18. Rollback and recovery procedures

### 18.1 Application-image rollback

Use this when a new application image is defective but the database schema is
still compatible with the previous release.

```bash
# Run on DIGA. Preserve the current env copy before editing image references.
cd /opt/marketplace/deploy
cp .env ".env.before-rollback-$(date -u +%Y%m%dT%H%M%SZ)"
chmod 600 .env.before-rollback-*
${EDITOR:-vi} .env

# Run on DIGA. Validate, pull previous images and recreate application services.
node /opt/marketplace/validate-deploy-env.mjs --env .env --api-env api.env
COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
$COMPOSE pull api storefront merchant-dashboard platform-admin
$COMPOSE up -d api storefront merchant-dashboard platform-admin caddy
$COMPOSE ps
```

- **Where:** DIGA, `/opt/marketplace/deploy`.
- **What:** changes only immutable image references and recreates application
  containers.
- **Expected:** validation passes, previous digests pull, services become
  healthy, and phase 15 smoke passes.
- **Failure:** previous image unavailable, schema incompatibility, or smoke
  failure. Stop; do not improvise schema edits.
- **Repeat:** safe to repeat between known-compatible approved digests.

Keep at least the current and previous approved images locally until rollback
confidence is established. Record the running SHA and digests before every
upgrade.

### 18.2 Database migration recovery

There is no automatic `prisma migrate down`. Do not use `prisma migrate reset`
on DIGA. Database recovery means restoring a known-good backup, normally after
stopping application writes.

Controlled sequence:

1. Record the maintenance window and stop application containers.
2. Preserve the broken state for diagnosis when disk allows.
3. Identify the last verified backup before the defective migration.
4. Restore into a clean validation database first when possible.
5. Only after validation, perform the staging restore using the documented
   PostgreSQL custom-format restore procedure.
6. Reapply only the canonical migration/RLS state belonging to the selected
   application release.
7. Restart applications and run phase 15 smoke tests.

This is deliberately not a copy-paste command block because restoring over a
live database is destructive. Require explicit operator approval and a verified
off-box backup before any restore.

### 18.3 Provisioning failure recovery

If a migration or ordered RLS file fails:

- Capture the exact file name and SQL error.
- Do not skip ahead to later RLS files.
- Do not manually grant broad table privileges.
- Fix the canonical migration/provisioning source or select the previous
  compatible release.
- Rerun the complete ordered RLS phase after correction.

### 18.4 Rollback decision table

| Symptom                            | Correct first response                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| One web container fails to start   | Inspect that container log; correct image/config; rollback only if image defective    |
| API readiness fails                | Inspect API/db/redis logs and runtime role; do not restore database automatically     |
| Search returns generic 503         | Read structured API warning; confirm provider/config; do not switch providers blindly |
| Migration fails before app startup | Stop before app startup; preserve error; use previous or corrected release            |
| Data corruption confirmed          | Stop writes and use controlled database recovery                                      |
| Redis/container restart only       | Inspect Redis logs/resources; database restore is unrelated                           |

### 18.5 IAM taxonomy remediation on the deployed database

Use this when the database was already provisioned by an older, defective
revision of an ops file — for example a `platform-staff-roles.sql` that did
not provision the complete permission catalog or grant matrix. The deployed
API image still contains the old revision in its internal `ops/` directory.
Executing `runprov` against that internal file would repeat the original
defect. Remediation instead applies the reviewed, corrected SQL directly
through the existing PostgreSQL container. No API image rebuild,
redeployment, or application downtime is required: the file only inserts
missing reference rows, corrects canonical role descriptions, and never
mutates application data or existing grants.

1. On the maintainer workstation, verify the corrected file checksum before
   transfer:

   ```bash
   # Run on the maintainer workstation (macOS: shasum; Linux: sha256sum).
   shasum -a 256 packages/db/ops/platform-staff-roles.sql
   # expected: 6f89bbe8572ab49fb2da6687aa726917f60cd626936c76e1e72c64e5e4d7089a
   ```

2. Transfer the exact reviewed file:

   ```bash
   # Run on the maintainer workstation.
   scp packages/db/ops/platform-staff-roles.sql \
     «diga-user»@«diga-host»:/opt/marketplace/platform-staff-roles.sql
   ```

3. On DIGA, re-verify the checksum of the transferred copy. A mismatch is a
   stop condition; never apply a file whose provenance is unverified.

   ```bash
   # Run on DIGA.
   sha256sum /opt/marketplace/platform-staff-roles.sql
   # expected: 6f89bbe8572ab49fb2da6687aa726917f60cd626936c76e1e72c64e5e4d7089a  /opt/marketplace/platform-staff-roles.sql
   ```

4. Capture the pre-application snapshot. Any later rollback is defined by
   this snapshot, so it is mandatory, not optional.

   ```bash
   # Run on DIGA. Snapshots the IAM taxonomy tables before remediation.
   cd /opt/marketplace/deploy
   set -a; . ./.env; set +a
   COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
   $COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 <<'SQL'
   CREATE TABLE prov_snap_permission AS
     SELECT code, "scopeCode" FROM "Permission";
   CREATE TABLE prov_snap_role AS
     SELECT code FROM "Role";
   CREATE TABLE prov_snap_rolepermission AS
     SELECT "roleCode", "permissionCode", "permissionScopeCode" FROM "RolePermission";
   SQL
   ```

   If the snapshot tables already exist from an earlier remediation, do not
   overwrite them: they describe that earlier boundary. Choose a stamped
   suffix (for example `prov_snap_permission_20260101`) and use it
   consistently in both the snapshot and any rollback.

5. Apply the corrected file directly through the PostgreSQL container:

   ```bash
   # Run on DIGA. Applies the reviewed file through the db container, not the API image.
   cd /opt/marketplace/deploy
   docker compose --env-file .env -f docker-compose.deploy.yml exec -T db \
     psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
     < /opt/marketplace/platform-staff-roles.sql
   ```

   - **Expected:** output ends with `COMMIT`. `WARNING` lines naming exact
     unexpected grants (role and permission pair) are operator-review items,
     not failures; the rows are preserved. Record them in the deployment log.
   - **Failure:** any `ERROR` line. The file executes in one transaction, so
     a failure leaves the database completely unchanged. Read the precise
     diagnostic (missing definitions, incompatible action classification,
     canonical grants not established, or cross-scope grants), reconcile the
     named rows manually, and rerun. Do not proceed past a failure.

6. Verify with the phase-10 verification queries: permission catalog counts,
   exact per-role grant counts, and the zero-row orphan-grant check.

- **Repeat:** safe to repeat; the file is idempotent. Each rerun revalidates
  the complete catalog and matrix and re-reports unexpected grants.

### 18.6 IAM taxonomy provisioning rollback

The provisioning files are additive-only: they insert missing reference rows
and correct canonical role descriptions. Rolling back means removing exactly
the rows the application added, nothing more.

Never delete grants by matching the `reason` column or any other free-text
field. Rows created outside the remediation can carry identical reason text,
reason is not a provenance key, and text matching cannot distinguish rows
that existed before application from rows the application added. The only
correct rollback boundary is the difference between the pre-application
snapshot (section 18.5 step 4) and the post-application state. Without a
snapshot there is no precise boundary — stop and reconcile manually rather
than approximating one with text matching.

1. Review the exact post-minus-pre difference before deleting anything:

   ```bash
   # Run on DIGA. Lists rows present now but absent from the snapshot.
   cd /opt/marketplace/deploy
   COMPOSE="docker compose --env-file .env -f docker-compose.deploy.yml"
   $COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
     "select rp.\"roleCode\", rp.\"permissionCode\", rp.\"permissionScopeCode\" from \"RolePermission\" rp
      where not exists (select 1 from prov_snap_rolepermission s
        where s.\"roleCode\"=rp.\"roleCode\" and s.\"permissionCode\"=rp.\"permissionCode\"
          and s.\"permissionScopeCode\"=rp.\"permissionScopeCode\") order by 1, 2;" \
     -c "select p.code, p.\"scopeCode\" from \"Permission\" p
      where not exists (select 1 from prov_snap_permission s
        where s.code=p.code and s.\"scopeCode\"=p.\"scopeCode\") order by 1;" \
     -c "select r.code from \"Role\" r
      where not exists (select 1 from prov_snap_role s where s.code=r.code) order by 1;"
   ```

   Every listed row must be attributable to the remediation. If unrelated
   rows appear — grants created through governed application behavior or
   other operator action after the snapshot — stop; removing them would
   destroy legitimate state. Grants that existed before application are in
   the snapshot by construction and can never appear in this difference, so
   pre-existing customizations are always preserved.

2. Only when the difference is exactly the remediation-added rows, delete it
   in dependency order inside one transaction:

   ```bash
   # Run on DIGA. Removes exactly the post-minus-pre difference. Destructive:
   # requires the review in step 1 and explicit approval.
   cd /opt/marketplace/deploy
   $COMPOSE exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 <<'SQL'
   BEGIN;
   DELETE FROM "RolePermission" rp
    WHERE NOT EXISTS (SELECT 1 FROM prov_snap_rolepermission s
                      WHERE s."roleCode"=rp."roleCode" AND s."permissionCode"=rp."permissionCode"
                        AND s."permissionScopeCode"=rp."permissionScopeCode");
   DELETE FROM "Permission" p
    WHERE NOT EXISTS (SELECT 1 FROM prov_snap_permission s
                      WHERE s.code=p.code AND s."scopeCode"=p."scopeCode");
   DELETE FROM "Role" r
    WHERE NOT EXISTS (SELECT 1 FROM prov_snap_role s WHERE s.code=r.code);
   COMMIT;
   SQL
   ```

3. Role description corrections applied by the provisioning upsert are
   canonical documentation metadata, not privileges. Reverting them is
   neither required nor recommended, and the rollback intentionally leaves
   them in place.

## 19. Controlled DEP156 public payment validation

DEP156 is not part of initial LAN deployment. Do not add live credentials during
initial bootstrap.

Before payment validation:

1. Confirm the controlled public endpoint/tunnel plan and exactly which
   hostname is exposed.
2. Create or rotate sandbox credentials outside chat.
3. Update `api.env` locally on DIGA using a secure editor: change
   `PAYMENT_PROVIDER_DRIVER=disabled` to `PAYMENT_PROVIDER_DRIVER=chapa`, add
   `CHAPA_ENVIRONMENT=test`, set `CHAPA_PRIVATE_KEY` to the controlled test
   key and `CHAPA_WEBHOOK_SECRET` to a fresh `openssl rand -hex 32` value. No
   other secrets need regeneration. Restart only the API container afterward
   (`docker compose --env-file .env -f docker-compose.deploy.yml up -d api`)
   and re-run `validate-deploy-env.mjs`.
4. Confirm webhook signature verification and failure paths.
5. Run only the approved non-production payment scenario.
6. Remove or rotate temporary credentials and close the tunnel afterward as
   required by the approval.

Never expose PostgreSQL, Redis, Elasticsearch, or the API container port to the
public internet. Payment exposure, when approved, is through Caddy only.

## Appendix A. Offline/emergency image transfer fallback

Normal deployment uses GHCR. If the registry is unreachable during an approved
emergency and a maintainer has an `x86_64` build host, images may be built
externally, exported, copied, and loaded. This fallback is not compiled on DIGA,
but it does not produce registry digest evidence and must be recorded as a
deviation.

On the build machine:

```bash
# Run on an external x86_64 build machine at the approved clean commit.
node tooling/build-images.mjs --platform linux/amd64
SHA=$(git rev-parse --short=12 HEAD)
mkdir -p ~/diga-images && cd ~/diga-images
for img in api storefront merchant-dashboard platform-admin; do
  docker save "spareparts-${img}:${SHA}" | gzip -1 > "spareparts-${img}-${SHA}.tar.gz"
done
scp spareparts-*-"${SHA}".tar.gz «diga-user»@«diga-host»:/opt/marketplace/images/
```

On DIGA:

```bash
# Run on DIGA. Loads externally built images.
mkdir -p /opt/marketplace/images
cd /opt/marketplace/images
for f in *.tar.gz; do gunzip -c "$f" | docker load; done
```

Then set the four image references in `deploy/.env` to the explicit local tags
(`spareparts-api:«sha»` and so on), validate, and continue. Return to immutable
GHCR digest references afterward.

## Final deployment evidence checklist

Record these items in the deployment log:

- release commit SHA and four image digests;
- GitHub Actions run URL and vulnerability-scan result;
- image architecture output (`linux/amd64` for all four);
- migration count and RLS/policy verification output;
- runtime role verification output;
- bootstrap account/correlation reference, but not the invitation token;
- readiness and smoke-test output;
- LAN hostname and port-isolation verification output;
- resource/benchmark files and conclusions;
- backup timestamp and off-box location;
- any deviations, failed attempts, or deferred items.

Containers running is not completion evidence. Completion requires smoke,
security, backup, and evidence checklist satisfaction or explicit approved
exceptions.
