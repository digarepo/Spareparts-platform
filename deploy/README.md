# DIGA operator bundle — consolidated release deployment

This bundle contains everything needed for a manual, reviewable deployment
of the approved release to DIGA. Nothing here is installed yet.

## Contents

| File                          | Purpose                                                             |
| ----------------------------- | ------------------------------------------------------------------- |
| `diga-deploy`                 | The consolidated deployment script (review it before running)       |
| `DIGA-DEPLOY-INSTALL.md`      | Full security design, install/transition procedure, revocation      |
| `docker-compose.deploy.yml`   | Deployment topology reference (matches what is already on DIGA)     |
| `release.env`                 | The approved release manifest — four immutable digests + source SHA |
| `release.env.example`         | Manifest format reference                                           |
| `migration-approval.manifest` | PROPOSED migration approval — review, personalize, then install     |
| `SHA256SUMS`                  | Checksums of every file in this bundle                              |

## Approved release

```
RELEASE_SHA=be7cbc634856b89c09d7a8d47f1dfaab4e3e966b
```

Runtime-verified linux/amd64 images (release workflow run 50887021791).
Digests are in `release.env`.

## Manual deployment — no permanent privilege changes required

Review `DIGA-DEPLOY-INSTALL.md` first for the full context. The short path
for an operator who wants no sudoers rules at all:

```bash
# 1. Verify the bundle
cd ~/deploy-incoming-v5 && sha256sum -c SHA256SUMS

# 2. Configuration backup (as root, preserves everything that exists today)
sudo bash -c '
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  install -d -o diga -g diga -m 0700 /opt/marketplace/backups
  cd /opt/marketplace/deploy
  tar -czf "/opt/marketplace/backups/config-${stamp}.tar.gz" \
    .env api.env Caddyfile docker-compose.deploy.yml \
    docker-compose.storefront-fix.yml 2>/dev/null
  chmod 600 "/opt/marketplace/backups/config-${stamp}.tar.gz"
  echo "backed up: config-${stamp}.tar.gz"'

# 3. Install the script (root-owned, not writable by anyone else)
sudo install -d -o root -g root -m 0755 /usr/local/libexec/lemekina
sudo install -o root -g root -m 0755 \
  ~/deploy-incoming-v5/diga-deploy /usr/local/libexec/lemekina/diga-deploy

# 4. Trusted-path ownership transition (one-time; running services unaffected)
sudo bash -c '
  chown root:root /opt/marketplace && chmod 755 /opt/marketplace
  chown -R root:root /opt/marketplace/deploy && chmod 700 /opt/marketplace/deploy
  install -d -o root -g root -m 0700 /opt/marketplace/deploy-state
  if [ -d /opt/marketplace/backups ] && [ -n "$(ls -A /opt/marketplace/backups 2>/dev/null)" ]; then
    install -d -o diga -g diga -m 0700 /opt/marketplace/backups-legacy
    mv /opt/marketplace/backups/* /opt/marketplace/backups-legacy/ 2>/dev/null || true
  fi
  chown root:root /opt/marketplace/backups || install -d -o root -g root -m 0700 /opt/marketplace/backups
  chmod 700 /opt/marketplace/backups'

# 5. api.env must carry the explicit checkout financial policy — add if absent:
#    CHECKOUT_PRICE_TAX_TREATMENT=inclusive
#    CHECKOUT_VAT_RATE=0.15
#    CHECKOUT_SHIPPING_FLAT_AMOUNT=50.00
#    CHECKOUT_SHIPPING_FREE_THRESHOLD=2000.00

# 6. Root docker client needs GHCR auth once (credentials are per-user):
sudo docker login ghcr.io -u «github-user»

# 7. Install the approved manifest
sudo install -o root -g root -m 0600 ~/deploy-incoming-v5/release.env \
  /opt/marketplace/deploy/release.env

# 7b. Migration approval — REQUIRED for this release: 5 of the 9 pending
#     migrations replace CHECK constraints or unique indexes (no tables,
#     business columns or records are dropped). The deployment stops
#     without your explicit approval. First VERIFY the checksums yourself
#     against the release source or the target image, edit approved_by and
#     approved_at to your identity and review time, then install:
sudo install -o root -g root -m 0644 \
  ~/deploy-incoming-v5/migration-approval.manifest \
  /opt/marketplace/deploy/migration-approval.manifest

# 8. Deploy — password-authenticated sudo, nothing permanent
sudo /usr/local/libexec/lemekina/diga-deploy --deploy
```

## Rollback (manual, same trust model)

```bash
sudo /usr/local/libexec/lemekina/diga-deploy --rollback
```

## If something fails

The script fails closed: an aborted run leaves the previous release running
or attempts application-image rollback automatically when a verified target
exists. Logs: `/opt/marketplace/deploy-state/deploy.log`. Backups:
`/opt/marketplace/backups/`. No automatic database restoration exists — by
design.

## Revocation

```bash
sudo rm /usr/local/libexec/lemekina/diga-deploy
```

No sudoers entries exist to remove under the manual procedure; nothing
persists beyond the installed script and the ownership transition. After a
successful upgrade the approval manifest is inert (bound to that one
release) but should be removed:
`sudo rm /opt/marketplace/deploy/migration-approval.manifest`
