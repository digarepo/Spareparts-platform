# diga-deploy — consolidated deployment script: review and installation

**Status: pending operator review. Nothing in this document has been
installed or executed on DIGA.** Installation requires actions only the
operator can perform (root file placement, sudoers entry). This document is
the review vehicle: read it before approving installation.

## What this is

`deploy/diga-deploy` is a single non-interactive bash script that performs a
complete release deployment on DIGA in one unattended run:

1. **Preflight** — fixed-path validation, single-instance lock, root check.
2. **Verified backups** — `pg_dump` custom format validated with
   `pg_restore --list` from the postgres image; media and redis volume
   archives validated with `tar -tz`. A backup that cannot be read aborts
   the deployment before anything changes.
3. **Image pull** — the four approved application digests plus the three
   infrastructure images.
4. **Rollback target capture** — before changing anything, the currently
   deployed release is recorded as the rollback target (from the script's
   own active-release record, or — first run only — from the live container
   image references).
5. **Migrations** — `prisma migrate deploy` in an ephemeral container on the
   internal network, using the provisioning connection. Forward-only, exactly
   as in the canonical runbook.
6. **Ordered RLS provisioning** — every `rls/[0-9]*.sql` file in order,
   including the corrective files added this cycle (runtime-role hardening,
   empty-GUC trigger hardening).
7. **Operational provisioning** — runtime login role (idempotent, refreshes
   its password from `.env`) with posture verification; reference data;
   platform and tenant role taxonomies. These files fail closed on drift
   by design; a failure aborts before any application change.
8. **Deployment** — `docker compose up -d` with image references injected
   through the process environment. The secrets file is never edited.
9. **Health verification** — API readiness polling (up to 60 s), container
   health state, and the failure-class log scan (permission denied, missing
   RLS context, search provider failures).
10. **Automatic rollback** — if health verification fails after deployment,
    the script redeploys the recorded previous release images and verifies
    them, then exits nonzero either way. Read the rollback caveat below
    before approving this behavior.

`sudo /opt/marketplace/deploy/diga-deploy --rollback` performs the
operator-initiated application rollback at any later time.

## Security design (why the restricted sudo rule is safe)

The intended sudoers entry is:

```
diga ALL=(root) NOPASSWD: /opt/marketplace/deploy/diga-deploy
```

This grants the deployment user exactly one capability: running this script
as root, with any of its two valid arguments. The design constraints that
make this acceptable:

- **The script must be root-owned and non-writable** (`root:root`, mode
  `0755`), in a root-owned directory. If `diga` could write or replace it,
  the sudo rule would be arbitrary root execution. This is the single most
  important installation invariant.
- **Two valid inputs total**: no argument (deploy) or `--rollback`. Anything
  else exits with usage. There are no environment-dependent behaviors, no
  flags, no interactive prompts, no alternative config paths.
- **No user-controlled configuration**. The script reads exactly three
  config files at fixed paths (`.env`, `api.env`, `release.env`), all
  root-owned after installation. They are parsed line-by-line into data —
  never `source`d, never `eval`'d. Malformed lines abort the run.
- **The release manifest is strictly validated**: the only permitted keys
  are the four image references and `RELEASE_SHA`; image values must match
  the exact `ghcr.io/digarepo/spareparts-*@sha256:<64 hex>` shape. The
  deployment user cannot influence which images run, cannot inject registry
  or tag references, and cannot add keys.
- **sudo's default `env_reset` applies**, and the script additionally sets
  its own `PATH` and `umask` explicitly.
- **A single-instance lock** prevents concurrent runs.
- The deployment user gains no shell, no editor, no docker socket access,
  and no ability to run any other command as root.

Residual trust (impossible to remove, worth stating): the script runs
`docker compose` as root, and docker root-equivalence is inherent — anyone
who can define compose input controls the host. That is exactly why the
compose file, env files, manifest and script are all root-owned: the sudo
rule must never become a path for `diga` to influence any of them.

## What the script deliberately does NOT do

- No database rollback or schema reversal. Migrations are forward-only,
  matching the canonical runbook. Backups are the disaster-recovery path.
- No modification of permissions, sudoers, sshd, docker group membership,
  firewall, or any infrastructure security configuration.
- No changes to `.env` or `api.env` — secrets are read, never written.
- No arbitrary host commands — there is no code path that executes operator
  or user-supplied text.

## Rollback caveat — review this before approving

Automatic rollback is **application-image rollback only**. Whether the
previous images run correctly against the migrated schema depends on the
release contents. For the current release candidate (`18b0e4a`), the new
migrations are additive or index-replacing, **with one exception**: the cart
uniqueness migration replaces the compound unique index with a partial
unique index, and the previous release's cart upsert depends on the compound
index. A rollback of tonight's release would restore a storefront whose
first-time cart writes may fail. The deployment itself fixes strictly worse
production defects, so the honest trade-off is: automatic rollback is
preferable to a half-working new release, but it is not a return to a fully
healthy system. The script logs both outcomes verbosely and exits nonzero
after any auto-rollback so the operator investigates in the morning rather
than trusting a silent recovery.

If you would rather the script NOT auto-rollback (leave the failed release
running for diagnosis), say so before installation — it is a two-line change.

## Installation procedure (operator only, requires full root)

Everything below runs on DIGA as root. The deployment user performs no part
of it.

```bash
# 1. Copy the script and manifest template onto DIGA (from the repo deploy/
#    directory, transferred with the other deployment files).
install -o root -g root -m 0755 diga-deploy /opt/marketplace/deploy/diga-deploy
install -o root -g root -m 0600 /dev/null /opt/marketplace/deploy/release.env

# 2. Write the approved release digests into release.env (root editor).
#    Format per release.env.example. Validate visually: four digest
#    references + RELEASE_SHA, nothing else.

# 3. Root-own the configuration inputs the script reads.
chown root:root /opt/marketplace/deploy/.env /opt/marketplace/deploy/api.env \
  /opt/marketplace/deploy/docker-compose.deploy.yml /opt/marketplace/deploy/Caddyfile
chmod 600 /opt/marketplace/deploy/.env /opt/marketplace/deploy/api.env

# 4. Create root-owned state and backup directories.
install -d -o root -g root -m 0700 /opt/marketplace/deploy-state /opt/marketplace/backups

# 5. Install the sudoers rule. Use visudo -f for syntax checking.
visudo -f /etc/sudoers.d/diga-deploy
# Contents (exactly one line):
# diga ALL=(root) NOPASSWD: /opt/marketplace/deploy/diga-deploy
chmod 440 /etc/sudoers.d/diga-deploy

# 6. Authenticate ROOT's docker client to GHCR. The script pulls as root and
#    docker credentials are per-user — the diga user's existing ghcr login
#    does not apply. One-time interactive step:
docker login ghcr.io -u «github-user»
# Paste a read:packages token at the hidden prompt. Verify:
docker pull ghcr.io/digarepo/spareparts-api@sha256:1e7bd5ea7dd9fa76bbedbe847d18287d9d48fd7ea1c100daa3be24760179df73

# 7. Verify root can use the compose plugin and the runtime tools the script
#    needs. Docker CLI plugins can live in the installing user's home; if
#    `docker compose version` fails as root, install the plugin system-wide
#    (for example /usr/local/libexec/docker/cli-plugins) rather than weakening
#    the script.
docker compose version
docker --version
flock --version | head -1
```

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

The script validates their presence in preflight and refuses to deploy
without them, because this class of breakage is invisible to health
readiness: containers start and pass checks while every checkout quote
fails. This exact failure mode was caught by the production-shaped harness
during integration verification.

Nightly execution by the deployment user:

```
sudo /opt/marketplace/deploy/diga-deploy
```

Operator-initiated rollback at any later time:

```
sudo /opt/marketplace/deploy/diga-deploy --rollback
```

## Pre-installation verification already performed

- `bash -n` syntax validation passes.
- Every provisioning file's reapply behavior was tested against a local
  database: `reference-data.sql` and `tenant-staff-roles.sql` are cleanly
  idempotent; `platform-staff-roles.sql` fails closed on drift **by design**
  (abort-before-deploy is the correct response); `runtime-login-role.sql`
  requires password substitution and is applied through the canonical sed
  path, guarded by a hex-password format check so the substitution can never
  become an injection vector.
- Backup verification uses `pg_restore --list` from the postgres image
  rather than stdin tricks (custom-format archives are not reliably
  seekable on stdin).

## Known limitations

- The script assumes the database and redis containers are already running
  (true tonight: production is live). A from-scratch installation still
  follows the canonical runbook phases 1–7 first.
- Off-box backup copy remains a separate operator step (runbook phase 17);
  automating it requires credentials management beyond this script's scope.
- The browser-level smoke tests and LAN client verification (runbook phases
  13–15) are inherently interactive and remain manual.
