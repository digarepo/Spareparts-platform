# diga-promoter operator installation procedure

One-time installation of the pull-based release promoter on DIGA. Every
step is exact. Total operator time is roughly fifteen minutes plus the
cosign download. Nothing here modifies the existing deployment machinery;
the promoter is additive and its removal restores the exact manual posture.

Prerequisites:

- the existing deployment executor installed and verified per
  `deploy/DIGA-DEPLOY-INSTALL.md`;
- outbound HTTPS access to github.com and api.github.com from the host;
- root shell access.

## 1. Install cosign (signature verification)

```
curl -fsSL -o /tmp/cosign https://github.com/sigstore/cosign/releases/latest/download/cosign-linux-amd64
sha256sum /tmp/cosign
# Verify the checksum against the published release checksums before use:
curl -fsSL https://github.com/sigstore/cosign/releases/latest/download/cosign_checksums.txt | grep cosign-linux-amd64
# Compare manually; install only if they match exactly.
install -o root -g root -m 0755 /tmp/cosign /usr/local/bin/cosign
rm -f /tmp/cosign
```

## 2. Install the promoter

Copy `deploy/promoter/diga-promoter` from the verified release source tree
onto the host, then:

```
install -o root -g root -m 0755 diga-promoter /usr/local/libexec/lemekina/diga-promoter
install -o root -g root -m 0644 diga-promoter.service /etc/systemd/system/diga-promoter.service
install -o root -g root -m 0644 diga-promoter.timer /etc/systemd/system/diga-promoter.timer
```

## 3. Configure the lane

```
install -o root -g root -m 0600 promoter.env.example /opt/marketplace/deploy/promoter.env
```

Edit `/opt/marketplace/deploy/promoter.env`:

- staging host: `LANE=staging` (the example default)
- production host: `LANE=production` and adjust
  `EXPECTED_SIGNER_IDENTITY` to the production workflow path:
  `https://github.com/digarepo/Spareparts-platform/.github/workflows/release-production.yml@refs/heads/main`
- set `HEALTH_URL` to the externally routed API readiness endpoint
  (for example `https://<host>/api/health/ready`)

After editing, ownership and mode must remain exact:

```
chown root:root /opt/marketplace/deploy/promoter.env
chmod 0600 /opt/marketplace/deploy/promoter.env
```

## 4. Provision the read-only channel credential

Create a GitHub fine-grained personal access token (or machine-user token)
with exactly one permission: read-only access to releases and metadata on
the repository. No contents write, no packages write, no actions access.

```
install -o root -g root -m 0600 /dev/null /opt/marketplace/deploy/promoter-credential
# Write the token as the single line of the file with a root editor.
```

Revocation of this credential must never break existing deployments: it
only stops future polls. Rotation is replacing the file contents.

## 5. Verify the installation without activating

The promoter is a bounded one-shot; run it once manually and read the
journal:

```
/usr/local/libexec/lemekina/diga-promoter
echo "exit: $?"
cat /opt/marketplace/deploy-state/promoter-journal.log
```

Expected first-run outcomes, all healthy:

- `POLL: channel unreachable or no release yet` when no manifest exists;
- `POLL: sequence N already at or below applied floor` when the lane is
  current;
- `CANDIDATE` followed by the full verification chain when a release is
  pending. In that case the run performs a real deployment — exactly as
  designed. Do not execute the manual verification run on production
  unless a deployment is acceptable.

The security self-check must pass: `chmod 644` the config temporarily and
confirm the run aborts with `trusted path mode` in the journal, then
restore `0600`. This proves the trusted-path verification is active.

## 6. Activate the timer

```
systemctl daemon-reload
systemctl enable --now diga-promoter.timer
systemctl list-timers diga-promoter.timer
```

The first activation poll starts five minutes after boot or enablement.
Every run is journaled append-only at
`/opt/marketplace/deploy-state/promoter-journal.log` before any external
notification is attempted.

## 7. Rollback and revocation

Disable automation completely, restoring the exact manual posture:

```
systemctl disable --now diga-promoter.timer
```

Nothing else changes: the manual deployment flow through
`deploy/DIGA-RUNBOOK.md` is untouched because the promoter is a consumer
of the same machinery, not a replacement.

Full revocation removal:

```
systemctl disable --now diga-promoter.timer
rm -f /etc/systemd/system/diga-promoter.timer /etc/systemd/system/diga-promoter.service
systemctl daemon-reload
rm -f /usr/local/libexec/lemekina/diga-promoter
rm -f /opt/marketplace/deploy/promoter.env /opt/marketplace/deploy/promoter-credential
rm -f /opt/marketplace/deploy/promoter-verify-key.pem
```

Revoking the channel credential alone (step 4 token) stops all future
discovery without touching the host; revoke it in GitHub if compromise is
suspected. The promoter fails closed: an invalid credential means no
releases are ever discovered or applied.

## 8. Operator decisions required before activation

- Staging poll cadence: the timer default is five minutes with one minute
  of randomized jitter. Adjust `OnUnitActiveSec` for freshness versus
  noise.
- Production approval reviewers: configure the `production` GitHub
  Environment required reviewers before the production lane can ever
  publish. Without that configuration the production workflow cannot run
  its publication job, which is the correct fail-closed posture.
- Notification ownership: the deployment journal is authoritative in the
  pilot. External notification wiring is a later operator decision and is
  never a deployment dependency.
