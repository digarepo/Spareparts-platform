# Pull-based deployment implementation evidence

Status: implemented and verified in disposable infrastructure. Nothing is
active on DIGA; activation requires the operator installation procedure in
`deploy/promoter/INSTALL.md` and explicit authorization. The design
authority remains `docs/architecture/pull-based-deployment.md`.

## Implemented components

### CI release lanes

- `.github/workflows/release-staging.yml`: on every push to dev, excludes
  documentation-only changes, builds and publishes the four immutable
  images through the existing deploy-images machinery (reused as a
  callable workflow, unmodified in behavior), classifies migration risk
  with the same destructive-operation patterns the deployment executor
  enforces host-side, assembles the manifest, signs it with cosign keyless
  signing bound to the workflow identity, and publishes the immutable
  release record. Lane serialization through a concurrency group;
  monotonic sequence through run numbers.
- `.github/workflows/release-production.yml`: on pushes to main, resolves
  the exact images the staging lane already published for the source
  commit — never rebuilds — verifies SLSA provenance attestations exist,
  and publishes the production manifest only inside the `production`
  GitHub Environment, which requires named human reviewer approval.
- `tooling/assemble-release-manifest.py`: manifest assembly as a testable
  committed component rather than workflow-embedded script.
- Destructive migration detection blocks automatic publication entirely:
  flagged releases fall back to the documented manual approval flow,
  preserving design decision D5 exactly.
- Action pins are SHA-pinned and verified against upstream release tags
  (download-artifact v4.3.0, cosign-installer v4.1.4, login-action
  consistent with the existing pin).

### Host promoter

- `deploy/promoter/diga-promoter`: bounded one-shot POSIX agent implementing
  the complete verification chain: trusted-path assertions, channel
  discovery through static or github-releases adapters, strict manifest
  shape validation, signature verification (keyless in production,
  pinned-key harness substitution), monotonic sequence floor, atomic
  deployment input writing, invocation of the existing deployment executor
  unmodified, two-part health contract (readiness probe plus container
  digest identity verification), automatic application-image rollback on
  health failure with data explicitly untouched, append-only journal before
  any notification, and a guarded operator notification hook.
- systemd service and timer units consistent with the executor posture.
- `deploy/promoter/INSTALL.md`: exact installation, verification,
  activation, rollback and revocation procedure.

## Disposable verification evidence

Harness: `deploy/promoter/test/run-promoter-rehearsal.sh` — committed,
repeatable, self-tearing-down. Runs the real promoter inside a throwaway
Linux container simulating the DIGA layout against a static channel
container, with openssl pinned-key signatures as the documented keyless
substitution.

All six scenarios pass (evidence in `deploy/promoter/test/evidence/`):

| Scenario                                 | Result                                                           |
| ---------------------------------------- | ---------------------------------------------------------------- |
| authentic manifest promotes and verifies | PASS — full chain: signature, floor, executor, health, identity  |
| replayed sequence refused                | PASS — floor never rewinds                                       |
| tampered manifest refused                | PASS — signature verification stops before any deployment action |
| executor failure                         | PASS — journaled, sequence floor not advanced                    |
| health failure                           | PASS — automatic application rollback executed and journaled     |
| writable config (trusted-path violation) | PASS — abort before any channel contact                          |

The harness additionally surfaced and corrected two real implementation
defects during development, which is exactly its purpose: a `set -e`
interaction that aborted runs silently after trusted-path checks, and the
trusted-path verifier correctly refusing non-root-owned inputs (proven by
scenario 6's underlying behavior).

CI-side logic verified locally:

- manifest assembly: correct output shape, fail-closed on missing evidence;
- destructive migration classification: flags DROP/TRUNCATE/DELETE/TYPE
  change shapes, passes additive DDL, identical patterns to the host gate;
- both workflows parse as valid YAML with correct job topology.

## Honest limitations

- The keyless cosign chain itself is not exercised in the harness (cosign
  is absent locally); the signature-mechanics substitution is documented
  in the design and the production verification uses the pinned workflow
  identity. First live activation should verify one real keyless signature
  as an installation checkpoint.
- The reusable-workflow composition (`workflow_call` on deploy-images) is
  statically valid but can only be fully exercised by a real dev push after
  merge; the first automatic run is itself the activation test and produces
  durable evidence either way.
- The production lane has never run: it requires the `production` GitHub
  Environment reviewer configuration, which is an operator decision.
- Notification delivery beyond the journal is operator-configured through
  the hook; no external channel is assumed in the pilot.
