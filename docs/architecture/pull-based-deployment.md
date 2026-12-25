# Pull-based deployment architecture for private DIGA

Status: implemented and verified in disposable infrastructure; see `docs/deployment/pull-based-implementation-evidence.md`. Nothing is active on DIGA. Activation requires the operator installation procedure and explicit approval per the workstream boundary.

## Current state assessment

The existing deployment machinery is strong and must be reused, not replaced:

- `deploy-images.yml` builds all four application images for linux/amd64 from one source commit, publishes them to private ghcr.io with max-mode SLSA provenance and SPDX SBOM as OCI attestations, verifies package privacy, scans for vulnerabilities, and records digests in a release-evidence artifact. It is deliberately manual (`workflow_dispatch`).
- `deploy/diga-deploy` is a hardened POSIX shell deployment executor: root-owned trusted-path verification, secure-file assertions, database and media backup with restorability verification, digest-pinned pulls that verify the pulled image matches the approved manifest digest, migration approval validation, ordered RLS application, and infrastructure images that are never pulled or recreated.
- The DIGA runbook drives the human process end to end: release inputs are four immutable digests from one commit; mutable tags are a stop condition.

What does not exist today:

1. Any automatic deployment of `dev` to staging.
2. Any approved promotion path from `main` to production.
3. Any mechanism by which DIGA, a private host with no inbound connectivity exposure, learns that an approved release exists.
4. Cryptographic verification that a release manifest is authentic and was produced by the repository's own CI rather than by any party with registry push access.
5. Automated health and acceptance verification after deployment, and automated notification with recovery guidance.

## Design decisions

### D1. Pull-based release discovery, never push-based access

DIGA is private infrastructure. The correct direction of initiation is outbound from DIGA only: a small promoter agent running on DIGA polls a release channel over TLS, authenticates read-only, downloads the approved release manifest, verifies its authenticity, and only then invokes the existing deployment machinery locally. No inbound API, no webhook receiver, no new exposed endpoint, no tunnel.

The release channel is GitHub itself: immutable release manifests are published as signed artifacts attached to immutable, commit-bound release records. The promoter needs exactly one read-only credential with narrow scope, stored root-only on DIGA outside the deployment user, exactly like the existing registry authentication posture.

### D2. The release manifest is the only deployment authority

A release manifest is a small JSON document binding:

- the full source commit SHA;
- the four image digests (the same digests the manual runbook already requires);
- the git ref and environment class (`dev` staging lineage or `main` production lineage);
- the workflow run identity that produced it;
- the migration approval reference required by the existing migration gate;
- a monotonic release sequence number.

Manifests are immutable. A manifest is never mutated in place; corrections are new manifests with higher sequence numbers. The promoter records the last applied sequence and never applies a lower or equal one.

### D3. Authenticity and provenance verification chain

Registry push access alone must never be sufficient to cause a deployment. The promoter verifies, in order, and stops at the first failure:

1. The manifest signature. The CI workflow signs the manifest with sigstore cosign keyless signing, binding the signature to the GitHub Actions OIDC identity of the exact repository and workflow. Verification uses the public rekor transparency log and the expected repository/workflow identity — no signing private key exists anywhere.
2. The manifest digest matches the artifact actually downloaded.
3. Every image digest in the manifest exists in the registry and carries SLSA provenance attestations referencing the same source commit. `docker pull` by digest plus `cosign verify-attestation` (or the buildx attestation inspection already used in CI) proves the image bits are the bits CI built from that commit.
4. The source commit is reachable from the expected lineage branch (`dev` for staging, `main` for production).
5. The migration approval reference satisfies the existing `validate_migration_approval` gate unchanged.

This chain means an attacker with only registry push credentials cannot cause deployment of arbitrary images, because provenance verification ties images back to CI behavior on the real repository.

### D4. Environment promotion model

Two lanes with identical mechanics and different approval authority:

- **Staging lane**: merges into `dev` produce a release candidate build automatically. After CI green plus the existing image workflow evidence, a staging manifest is published automatically. The DIGA staging promoter applies eligible staging manifests without additional human approval. Staging is the always-current representation of dev.
- **Production lane**: merges into `main` produce candidate builds, but production manifests are published only through an explicit human approval step (GitHub Environments with required reviewers on the `production` environment). The DIGA production promoter applies approved production manifests.

The key invariant: the same immutable artifact is promoted. Nothing rebuilds for production. The production manifest references the identical digests that staging already ran, so what is verified in staging is bit-identical to what production runs.

### D5. Migration approval preservation

The existing migration approval gate is preserved exactly. The promoter never bypasses `validate_migration_assessment`/`validate_migration_approval`; manifests carry the approval reference, and migrations that expand beyond the approved assessment fail closed exactly as they do in the manual flow. Automatic deployment never means automatic migration approval: migration classes that require human judgment still require human judgment, encoded in the manifest approval reference.

### D6. Health and acceptance verification

After the existing deployment executor completes, the promoter performs the health contract:

1. Container health states green within bounded time.
2. API health endpoint responds with the expected release version.
3. A bounded smoke probe per application surface responds successfully.
4. Database migration status matches the manifest expectation.

Failures produce automatic rollback consideration, not automatic rollback execution: because the backup verification already exists, the design supports automatic restoration of the previous image set (application rollback without data rollback) for clear-cut health failure, while any database ambiguity fails closed to human decision with the evidence already collected. The pilot-scale honest posture: automatic application-image rollback on health-probe failure, never automatic data rollback.

### D7. Notification and recovery

Deployment outcomes (started, verified, failed, rolled-back) are appended to a local append-only deployment journal on DIGA immediately, before any external notification attempt. External notification is best-effort and must never be a deployment dependency. For the pilot, notification is an operator-visible journal plus optional email through the existing transactional provider; no new channels are introduced.

### D8. What the promoter is

The promoter is a small POSIX shell orchestrator plus a systemd timer (or cron entry) reusing the exact security posture of `diga-deploy`: root-owned trusted path, secure-file assertions, no secrets in shell history, bounded execution. It is deliberately not a long-running daemon: a timer-invoked bounded process has no memory-corruption accumulation, no websocket state, and a trivially auditable lifecycle. Poll cadence is minutes, not seconds.

## Proof of concept plan (disposable only)

The proof of concept must not touch DIGA. It runs entirely on disposable local infrastructure:

1. A throwaway directory tree mirrors the DIGA layout (`/opt/marketplace` structure) inside a scratch workspace with the same ownership model simulated by directory permissions.
2. A local OCI registry container substitutes for ghcr.io; scratch images built locally substitute for release images.
3. A static file server container substitutes for the release channel, serving a signed manifest; cosign verification is exercised against a local test key pair for the signature mechanics, with the keyless chain documented as the production substitution.
4. The promoter timer loop executes the real verification chain against the substitutes, performs the pull-and-verify steps against the local registry, and exercises the deploy executor in its dry-run/assessment modes.
5. Evidence captured: successful verification of an authentic manifest; refusal of a tampered manifest (modified digest); refusal of a replayed older sequence; refusal when provenance is absent; correct migration-approval gate behavior; journal contents.

What the proof does not include: any real DIGA access, any real registry credentials, any activation of timers on real infrastructure, any production or staging mutation.

## Rollback considerations

The promoter itself is additive: removing the systemd timer disables automation completely and restores the exact current manual posture. Manual deployment through the existing runbook remains possible at all times because the promoter is a consumer of the same machinery, not a replacement.

## Open operator decisions

- Final cadence for staging polling (minutes-scale tradeoff between freshness and noise).
- Whether production approval uses GitHub Environments reviewers (recommended; uses existing org controls) or a signed approval file in the repository (stronger audit but heavier process).
- Notification channel ownership for deployment outcomes.
- Whether the release channel uses GitHub Releases assets or OCI artifacts in the registry (both implementable; the decision is documented here as GitHub Releases assets for operability, with OCI artifacts as the fallback if release asset immutability guarantees prove insufficient).
