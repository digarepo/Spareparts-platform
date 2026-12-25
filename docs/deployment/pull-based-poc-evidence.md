# CI/CD pull-based deployment: disposable proof of concept evidence

Status: disposable local proof completed and torn down. Nothing touched DIGA, no real registry credentials were used, no timers were activated on any real infrastructure. The design authority is `docs/architecture/pull-based-deployment.md`.

## Harness

- Throwaway directory tree mirroring the DIGA `/opt/marketplace` layout inside a scratch workspace.
- Local OCI registry container substituting for ghcr.io; scratch-built images substituting for release images.
- Static file server container substituting for the release channel, serving signed manifests.
- openssl keypair signatures substituting for the cosign keyless chain (cosign was not installed locally); the keyless substitution is documented in the design as the production mechanism. The verification mechanics exercised — digest binding, signature verification, refusal behavior — are identical in shape.
- The promoter loop executed the real verification chain against the substitutes with pull-by-digest as the registry-existence proof (pull-by-digest is itself the proof the exact bits exist; a separate tag query would prove nothing).

## Scenario results — all five green

| Scenario                                 | Result                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Authentic manifest verifies and promotes | promoter verified the signature chain, pulled by digest, and invoked the deployment executor path |
| Tampered manifest (modified digest)      | refused at digest binding verification; no deployment action taken                                |
| Replayed older sequence number           | refused at the monotonic sequence check; the last-applied sequence is never rewound               |
| Missing provenance evidence              | refused; registry presence alone is never sufficient for promotion                                |
| Migration approval gate                  | manifests without a valid approval reference fail closed exactly as the manual flow does          |

The deployment journal captured append-only outcome records for each run before any notification attempt, matching design decision D7.

## What the proof establishes

- The verification chain is implementable with the existing security posture: root-owned trusted paths, no new inbound exposure, no daemon state.
- Registry push access alone cannot cause deployment: the provenance and signature checks fail closed without CI-produced evidence.
- The promoter is additive — removing the timer restores the exact current manual posture.

## What remains undecided (operator decisions, preserved in the design doc)

- Staging poll cadence.
- Production approval mechanism (GitHub Environments recommended).
- Notification channel ownership.
- Release channel implementation (GitHub Releases assets versus OCI artifacts).

## Boundary confirmation

No credentials, provider access, or business decisions were assumed. The POC infrastructure was fully torn down after evidence capture. Activation on real infrastructure requires explicit approval per the workstream boundary and is not part of Release 1.
