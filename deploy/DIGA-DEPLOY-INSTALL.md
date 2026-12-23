# diga-deploy — consolidated deployment script: review and installation

**Status: hardened revision, pending operator review. Nothing in this
document has been installed or executed on DIGA.** Installation requires
actions only the operator can perform (root file placement, sudoers
entries). This document is the review vehicle: read it before approving
installation.

## What this is

`deploy/diga-deploy` is a single non-interactive bash script that performs a
complete application release deployment on DIGA in one unattended run:

1. **Preflight** — argument validation, root check, single-instance lock,
   then verification of the entire trusted path: every directory in the
   chain, every input file, ownership and writability, with unexpected
   symlinks rejected outright.
2. **Configuration preflight** — all required values from `.env` and
   `api.env` validated before any mutation: provisioning credentials,
   `APP_DB_PASSWORD` in substitution-safe hex form, the explicit checkout
   financial policy, JWT secrets, media configuration, public URL.
3. **Verified backups** — `pg_dump` custom format is **restored into a
   disposable postgres container** and checked with real schema and data
   comparisons (applied-migration count and live row counts must match);
   the media archive covers the volume actually mounted into the running
   api container, identified by inspection rather than assumed by name;
   tar integrity is verified. A backup that fails verification aborts the
   deployment before anything changes.
4. **Application image pull** — the four approved application digests only,
   each verified against its pulled registry digest (manifest evidence
   correspondence). PostgreSQL, Redis, Caddy and every other infrastructure
   image are never pulled or recreated by an application release.
5. **Rollback target capture** — required when replacing an existing
   deployment: the machine-maintained active release record, or (first run
   only) the immutable digests of the currently running containers resolved
   through the image store — correct even when the containers were started
   from mutable tags. A deployment with no verifiable rollback target
   refuses to proceed.
6. **Migration compatibility assessment** — pending migrations are scanned
   for destructive operations (`DROP`, `TRUNCATE`, `DELETE`, column type
   rewrites) on a whitespace-normalized form, so statements split across
   lines cannot evade detection. Unattended deployment permits additive-only
   schema changes; anything else stops the run for human review, because
   application-image rollback cannot reverse destructive schema evolution.
   The only way forward is a valid operator approval manifest (see
   "Operator migration approval" below): a root-owned strictly parsed file
   binding the exact release SHA, the exact API image digest, the exact
   complete pending migration set and the SHA-256 of every individual
   migration file as it exists inside the target image. A missing, stale,
   incomplete or mismatched approval rejects the deployment whenever
   flagged migrations are present. There is no bypass flag, no force
   option, no wildcard and no environment variable that skips the scan.
7. **Migrations** — `prisma migrate deploy` in an ephemeral container on
   the internal network, using the provisioning connection delivered via a
   root-owned temporary env file. Forward-only, exactly as in the canonical
   runbook.
8. **Ordered RLS provisioning** — every `rls/[0-9]*.sql` file in order,
   applied through `psql -v ON_ERROR_STOP=1` inside the api image (the
   image ships `postgresql-client`; psql aborts on the first failed
   statement and supports the `:var` interpolation syntax some ops files
   use, which `prisma db execute` cannot process).
9. **Operational provisioning** — runtime login role (idempotent, refreshes
   its password from `.env` — never rotated automatically) with posture
   verification; reference data; platform and tenant role taxonomies. These
   files fail closed on drift by design; a failure aborts before any
   application change.
10. **Deployment** — `docker compose up -d --no-deps` scoped to exactly the
    four application services, with image references injected through the
    process environment. The secrets file is never edited. If a legacy
    `docker-compose.storefront-fix.yml` override is present it stays in the
    compose chain until the reconciliation in this document proves the
    release incorporates its function.
11. **Functional verification** — for every application container: bounded
    startup convergence polling (freshly recreated containers legitimately
    report `starting`), then final state (running, not restarting, not
    unhealthy) AND running-image digest equal to the manifest digest. Then
    API readiness with dependencies (bounded — cold boots take tens of
    seconds), anonymous product search, storefront accessibility plus real
    asset resolution, merchant dashboard and platform admin accessibility,
    existing-data preservation (the fingerprint is captured BEFORE any
    migration, RLS or provisioning change), media retrieval of a
    pre-existing asset, and checkout policy behavior verified through the
    api process environment (`GET /checkout/quote` is customer-scoped, so
    an anonymous 401 proves the route exists — policy values are verified
    directly). Failure-class API log scan last.
12. **Failure handling** — if verification fails after deployment, the
    script redeploys the recorded previous release's application images and
    verifies them, then exits nonzero either way. Database state is never
    automatically restored or overwritten — backups are the manual
    disaster-recovery path.

`sudo /usr/local/libexec/lemekina/diga-deploy --rollback` performs the
operator-initiated application rollback at any later time, under a separate
sudo rule from deployment.

## Security design

The intended sudoers entries are **two separate rules with explicit
arguments**:

```
diga ALL=(root) NOPASSWD: /usr/local/libexec/lemekina/diga-deploy --deploy
diga ALL=(root) NOPASSWD: /usr/local/libexec/lemekina/diga-deploy --rollback
```

Deployment authorization and manual rollback authorization are distinct
capabilities: either rule can be granted, withheld or moved to a different
operator independently.

- **The script lives at `/usr/local/libexec/lemekina/diga-deploy`**,
  `root:root` mode `0755`, under the already root-owned libexec tree. It
  verifies its own ownership and writability on every run.
- **Exactly two valid inputs total**: `--deploy` or `--rollback`. No
  defaults, no other flags, no environment-dependent behavior.
- **No user-controlled configuration reaches execution.** `.env`,
  `api.env`, `release.env`, the optional migration approval manifest and
  the compose definitions are read from fixed root-owned paths only,
  parsed line-by-line as data — never `source`d,
  never `eval`'d. Every file is verified not to be a symlink, to be
  root-owned, and to be non-writable by group or other — and every parent
  directory in the chain is verified root-owned, because a writable parent
  allows replacing trusted files wholesale.
- **The release manifest is strictly validated**: exactly the four image
  keys plus `RELEASE_SHA`; each image must match its own service's
  `ghcr.io/digarepo/spareparts-*@sha256:<64 hex>` shape (repo-to-service
  mapping is enforced, not just the general format); duplicates, unknown
  keys, empty values and malformed lines abort; the source identity must be
  the complete 40-hex commit. After pulling, each image's recorded registry
  digest must equal the manifest value — release-evidence correspondence is
  verified, not assumed.
- **Secrets never appear on command lines or in logs.** The provisioning
  DSN travels in a `mktemp` env file under the root-only state directory;
  database passwords travel through stdin into the container shell where
  they are read into `PGPASSWORD` — never as `docker exec` arguments or
  environment flags visible in the process table; psql invocations use a
  passwordless DSN plus `PGPASSWORD` in the container environment rather
  than embedding credentials in the connection string; all captured
  command output is sanitized before reaching the log. Nothing rotates
  secrets automatically.
- **sudo's default `env_reset` applies**, and the script additionally sets
  its own `PATH` and `umask` explicitly.
- **A single-instance lock** prevents concurrent runs.
- The deployment user gains no shell, no editor, no docker socket access,
  and no ability to run any other command as root.

Residual trust (impossible to remove, worth stating): the script runs
`docker compose` as root, and docker root-equivalence is inherent — anyone
who can define compose input controls the host. That is exactly why every
input in the chain is root-owned and verified: the sudo rules must never
become a path for `diga` to influence any of them.

## What the script deliberately does NOT do

- No database rollback, schema reversal or automatic data restoration.
  Migrations are forward-only; backups are the disaster-recovery path and
  require explicit operator action to use.
- No infrastructure mutation: PostgreSQL, Redis, Caddy, Tailscale, the
  systemd HTTPS forwarder and their image versions are untouched by
  application releases.
- No modification of permissions, sudoers, sshd, docker group membership,
  firewall, or any infrastructure security configuration.
- No changes to `.env` or `api.env` — secrets are read, never written.
- No arbitrary host commands — there is no code path that executes operator
  or user-supplied text.

## Rollback caveat — review this before approving

Automatic rollback is **application-image rollback only**. Whether the
previous images run correctly against the migrated schema depends on the
release contents, which is why the migration-compatibility assessment
blocks destructive migrations from unattended deployment in the first
place. For the upgrade to `be7cbc6` the pending set (assuming DIGA's
applied inventory matches the running release `fa7a692`) is nine
migrations, five of which legitimately replace CHECK constraints or unique
indexes — flagged operations that require your explicit approval manifest.
None of the five drops removes a table, a business-data column or business
records; they relax constraints or replace indexes within the same
migration. Review them yourself before approving — the approval exists to
force exactly that review.

If you would rather the script NOT auto-rollback (leave the failed release
running for diagnosis), say so before installation — it is a two-line
change.

One specific consequence for this upgrade pair: `fa7a692` predates
`GET /checkout/quote` — the route was introduced in the target release
cycle. The hardened verification probe expects an auth-gated 401/403 and
correctly reports a 404 as a failure. This never affects verification of
the target release, but a rollback to `fa7a692` cannot pass that probe:
the script will report "rollback deployed but health verification failed"
even though the rollback itself executed correctly. Treat the checkout
line as the documented exception in that one direction, verify the other
signals (container states, image digests, search, storefront, merchant,
admin), and do not mistake it for a failed rollback.

## Operator migration approval

When flagged migrations are pending, the deployment stops with
`no operator approval manifest` until you install one at
`/opt/marketplace/deploy/migration-approval.manifest`. The format:

```
approval_version=1
release_sha=<40-hex source commit of the target release>
api_image=<exact target API image digest reference>
approved_by=<your identity — replace the placeholder>
approved_at=<ISO-8601 time of YOUR review>
migration_count=<n>
<64-hex sha256>  <migration_name>/migration.sql     (one line per migration)
```

Rules that make this a real attestation rather than a bypass:

- The manifest is valid for exactly one release and one API image digest.
  A manifest left over from a previous release is stale and rejects the
  deployment — it can never silently authorize a later release.
- The checksum lines must cover the exact complete pending migration set:
  no missing entries, no extra entries. An unexpected additional pending
  migration invalidates the approval, so a release that grows new
  migrations after your review cannot deploy on the old approval.
- Every checksum is recalculated by the script from the actual migration
  files inside the pulled target image at deployment time. If the image
  content differs from what you reviewed, the deployment rejects.
- The file must be root-owned and not writable by group/other, like every
  other trusted input. The approval identity, review time and per-migration
  checksum evidence are written to the protected deployment log.

A proposed manifest for the reviewed nine-migration upgrade ships in the
operator bundle as `migration-approval.manifest`. **Verify it yourself
before installing**: recalculate the SHA-256 of each migration file in the
release source tree or the target image, compare against the listed
values, then replace the `approved_by` placeholder with your identity and
`approved_at` with your review time, and install:

```bash
sudo install -o root -g root -m 0644 migration-approval.manifest \
  /opt/marketplace/deploy/migration-approval.manifest
```

After the successful upgrade, remove it — it is bound to that one release
and becomes inert, but keeping the trusted surface small is good hygiene:

```bash
sudo rm /opt/marketplace/deploy/migration-approval.manifest
```

## Installation procedure (operator only, requires full root)

Everything below runs on DIGA as root. The deployment user performs no part
of it. Copy-paste-ready; stop immediately if any step fails.

```bash
# 0. Presuppose: existing deployment lives in /opt/marketplace (currently
#    diga:diga 700). The transition below preserves every file, preserves
#    operator access to existing backups, and does not disturb running
#    containers: docker volumes, container state, the systemd HTTPS
#    forwarder and Tailscale are all outside the affected tree.

# 1. CONFIGURATION BACKUP — before anything is replaced or re-owned.
install -d -o diga -g diga -m 0700 /opt/marketplace/backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
cd /opt/marketplace/deploy
tar -czf "/opt/marketplace/backups/config-${stamp}.tar.gz" \
  .env api.env Caddyfile docker-compose.deploy.yml \
  $(ls docker-compose.*.yml 2>/dev/null | grep -v 'docker-compose.deploy.yml' || true) \
  release.env release.active.env release.previous.env 2>/dev/null || true
chmod 600 "/opt/marketplace/backups/config-${stamp}.tar.gz"
# Also record the currently running image digests for posterity:
for c in api storefront merchant-dashboard platform-admin; do
  docker inspect --format '{{.Config.Image}}' "deploy-${c}-1" 2>/dev/null || true
done > "/opt/marketplace/backups/running-images-${stamp}.txt"
tar -tzf "/opt/marketplace/backups/config-${stamp}.tar.gz" >/dev/null \
  && echo "config backup verified: config-${stamp}.tar.gz"

# 2. Install the privileged executable.
install -d -o root -g root -m 0755 /usr/local/libexec/lemekina
install -o root -g root -m 0755 /path/to/diga-deploy \
  /usr/local/libexec/lemekina/diga-deploy

# 3. Ownership transition — the security boundary. The whole /opt/marketplace
#    tree becomes root-owned: a directory writable by the deployment user
#    anywhere in the chain would let them replace trusted files.
chown root:root /opt/marketplace
chmod 755 /opt/marketplace
chown -R root:root /opt/marketplace/deploy
chmod 700 /opt/marketplace/deploy
install -d -o root -g root -m 0700 /opt/marketplace/deploy-state
# Backups: every trusted ancestor of new backups must be root-owned, so the
# backup directory itself transitions to root. Existing operator backups are
# PRESERVED by relocation to a diga-owned legacy directory — readable by the
# deployment user, outside the trusted path, never touched by the script.
if [ -d /opt/marketplace/backups ] && [ -n "$(ls -A /opt/marketplace/backups 2>/dev/null)" ]; then
  install -d -o diga -g diga -m 0700 /opt/marketplace/backups-legacy
  mv /opt/marketplace/backups/* /opt/marketplace/backups-legacy/ 2>/dev/null || true
fi
chown root:root /opt/marketplace/backups 2>/dev/null || install -d -o root -g root -m 0700 /opt/marketplace/backups
chmod 700 /opt/marketplace/backups
# Application operation is unaffected: running containers hold their own
# mounts; the compose file and env files are only re-read at the next
# controlled deployment.

# 4. Install the sudoers rules (two separate entries, explicit arguments).
visudo -f /etc/sudoers.d/diga-deploy
# Contents (exactly these two lines):
#   diga ALL=(root) NOPASSWD: /usr/local/libexec/lemekina/diga-deploy --deploy
#   diga ALL=(root) NOPASSWD: /usr/local/libexec/lemekina/diga-deploy --rollback
chmod 440 /etc/sudoers.d/diga-deploy

# 5. Authenticate ROOT's docker client to GHCR (per-user credentials; the
#    diga user's login does not apply). One-time interactive step:
docker login ghcr.io -u «github-user»
# Paste a read:packages token at the hidden prompt. Verify:
docker pull ghcr.io/digarepo/spareparts-api@sha256:93b875a4484f5d3c5baeb709674e71f3f8a8481ab764f33d837fbe4f877d9e5a

# 6. Verify root can drive compose (plugin availability):
docker compose version

# 7. Write the approved release manifest (root editor):
install -o root -g root -m 0600 /dev/null /opt/marketplace/deploy/release.env
# Contents: four digest references + the complete RELEASE_SHA, exactly per
# deploy/release.env.example. Paste the digests recorded for the release in
# deploy/STAGING-ACCEPTANCE-DEFECTS.md — never bare tags.
```

### Reconciliation: docker-compose.storefront-fix.yml

DIGA's deploy directory contains `docker-compose.storefront-fix.yml`, an
operator-created override whose purpose is not recorded in the repository.
The script preserves it in the compose chain rather than silently dropping
it. Before the first controlled deployment, determine its function:

```bash
cd /opt/marketplace/deploy
# What it changes, in isolation:
docker compose --env-file .env -f docker-compose.deploy.yml config > /tmp/base.yml
docker compose --env-file .env -f docker-compose.deploy.yml \
  -f docker-compose.storefront-fix.yml config > /tmp/override.yml
diff /tmp/base.yml /tmp/override.yml
```

- If the diff is empty, the override is inert — archive it and remove it.
- If it patches the storefront service (image, env, ports, command),
  compare each setting against the release's behavior. The integrated
  release already carries the media URL, CSP and env hardening; overrides
  added for those purposes are superseded. Record the decision in the
  deployment log; remove the override only when its function is proven
  absorbed. Until then the script keeps it chained, preserving the existing
  effective configuration.

**Outcome of the actual DIGA review:** the override is a temporary
entrypoint correction for release `fa7a692` (`working_dir` plus the explicit
`@react-router/serve` command). The current release image bakes the same
`WORKDIR` and `CMD`, so its function is fully absorbed. It is harmless
while present (it restates identical values) and can be retired after the
`config` diff above confirms it; the step-1 backup preserves it regardless.

### Compose file synchronization

The staged `docker-compose.deploy.yml` and the file installed on DIGA were
diffed. The only differences are comments and a new optional passthrough
`MEDIA_TRUSTED_ORIGINS` used by the release's storefront CSP hardening.
Install the staged file — it is backward compatible (the variable defaults
to empty) and keeps the deployed definition in sync with the repository.

## Required operator action before the first run

The integrated release enforces explicit checkout financial policy in
production: the API refuses quote requests when the deployment has not
consciously configured them. DIGA's existing `api.env` was generated before
that requirement exists, so the operator must add the reviewed values
(runbook phase 4.2 canonical defaults shown):

```
CHECKOUT_PRICE_TAX_TREATMENT=inclusive
CHECKOUT_VAT_RATE=0.15
CHECKOUT_SHIPPING_FLAT_AMOUNT=50.00
CHECKOUT_SHIPPING_FREE_THRESHOLD=2000.00
```

The script validates their presence — and that every other required value
is configured — in preflight before any mutation, because this class of
breakage is invisible to health readiness: containers start and pass checks
while every checkout quote fails. This exact failure mode was caught by the
production-shaped harness during integration verification.

DIGA's media directory is already verified `spareparts:spareparts 700` —
the legacy ownership repair is **not** part of this procedure.

Nightly execution can run either through the optional sudoers grant or
directly by the operator with password-authenticated sudo — the script
verifies root execution only, and performs identically either way.

Unattended grant (optional, per the rules above):

```
sudo /usr/local/libexec/lemekina/diga-deploy --deploy
```

Operator-initiated rollback at any later time:

```
sudo /usr/local/libexec/lemekina/diga-deploy --rollback
```

## Validation after installation

```bash
# As diga (NOT root): the rule must be visible and scoped:
sudo -l
# Dry argument-surface check (rejects without touching anything):
sudo /usr/local/libexec/lemekina/diga-deploy --bogus   # must exit 2
sudo /usr/local/libexec/lemekina/diga-deploy           # must exit 2
# Trust-boundary spot checks:
ls -la /usr/local/libexec/lemekina/diga-deploy          # root:root 0755
ls -ld /opt/marketplace /opt/marketplace/deploy /opt/marketplace/deploy-state
stat -c '%U %a' /opt/marketplace/deploy/api.env         # root 600
```

## Permission revocation procedure

Removing the capability is two file removals — no service impact:

```bash
rm /etc/sudoers.d/diga-deploy                          # kills both sudo grants
rm /usr/local/libexec/lemekina/diga-deploy             # removes the mechanism
# Optional: return the tree to operator ownership (preserving the secure
# backup subdir for the root-owned archives):
chown -R diga:diga /opt/marketplace/deploy /opt/marketplace/deploy-state
chown diga:diga /opt/marketplace
```

Configuration backups under `/opt/marketplace/backups/` and the state log
under `/opt/marketplace/deploy-state/deploy.log` are retained for audit.

## Pre-installation verification already performed

- `bash -n` syntax validation passes; ShellCheck clean at warning level.
- **35-scenario disposable rehearsal** (`deploy/test/run-rehearsal.sh`)
  inside a container with a stubbed docker CLI: successful upgrade, fresh
  install, repeat deployment, successful rollback, plus every failure path
  — missing/symlinked/world-writable/operator-owned configuration, all
  manifest rejection classes, backup and isolated-restore failure, pull and
  digest-evidence failure, destructive-migration block, migration/RLS/ops
  failure, partial compose recreation, each functional health check, media
  volume resolution failure, missing rollback target, and argument-surface
  rejection.
- Every provisioning file's reapply behavior was tested against a local
  database: `reference-data.sql` and `tenant-staff-roles.sql` are cleanly
  idempotent; `platform-staff-roles.sql` fails closed on drift **by
  design**; `runtime-login-role.sql` applies through `psql -v` (the file's
  designed variable mechanism — `prisma db execute` cannot process psql
  variable syntax) inside the provisioning container; the password travels
  in the root-owned provisioning env file, never in argv.

## Known limitations

- The script assumes the database and redis containers are already running
  (true for the staging deployment). A from-scratch installation still
  follows the canonical runbook phases first.
- The isolated restore verification runs `pg_restore --exit-on-error`
  with `--no-owner --no-privileges` after replicating the complete live
  role set (policies reference roles beyond the well-known application
  roles), then compares row counts across Account, Tenant, Product,
  orders, order_items, inventory_items, media_assets and
  \_prisma_migrations. It proves schema and data integrity, not grant
  topology; role posture is separately verified in the provisioning phase
  against the live database.
- Backup write-quiescence: `pg_dump` is MVCC-consistent (a single snapshot;
  concurrent writes cannot corrupt it), and the media archive may race an
  in-flight upload — an acceptable documented trade-off for staging. If a
  fully quiesced media snapshot is ever required, pause uploads before the
  run (there is no automatic write-freeze).
- HTTPS/certificate validation is preserved, not weakened: the script
  performs no TLS changes; Caddy, certificates and bindings remain exactly
  as deployed.
- Off-box backup copy remains a separate operator step (runbook phase 17);
  automating it requires credentials management beyond this script's scope.
- The browser-level smoke tests and LAN client verification (runbook
  phases 13–15) are inherently interactive and remain manual.
