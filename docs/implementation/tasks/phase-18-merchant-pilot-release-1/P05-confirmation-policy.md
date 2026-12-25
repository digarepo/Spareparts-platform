# P05: Confirmation policy in shadow mode

Status: implemented locally on `lemekina/p05-confirmation-policy` (stacked on P04 `64ecfa1`). Shadow mode records decisions only; manual merchant confirmation remains the sole confirmation path. Nothing staged or deployed.

## Implemented scope

- **Pure decision engine** (`confirmation-eligibility.ts`): eligibility as a total function over assembled facts with machine-readable reason codes. Every failing input contributes its reason so partial outcomes are explainable; eligibility requires the empty reason set. Policy version 1.
- **Shadow evaluator** consuming the durable `order_created` event stream: bounded batches, short independent transactions, per-order failure isolation (one poisoned order never blocks the backlog), idempotent decision rows by unique constraint, orphan-order events fail closed with `evaluation_input_missing` rather than being skipped silently.
- **Feature gate** `ORDER_CONFIRMATION_POLICY_MODE`: `off` default, `shadow` records only, `enforced` throws loudly at boot because enforcement does not exist in this release. Rollback is configuration-only.
- **Merchant opt-in surface**: `GET/PUT /tenant/settings/confirmation-preferences` with `view:settings`/`act:settings` permission boundaries, governed tenant-settings audit evidence, and the honest `enforcementActive: false` contract so no client can imply automatic confirmation exists.
- **Decision evidence** (`order_confirmation_decisions`): append-only, system-actor-only, invisible to tenant and platform actors in release 1. Fact snapshots carry identifiers, quantities, and boolean states — never buyer contact details.

## Architecture decisions

1. **Evaluation consumes the event stream, never checkout synchronously.** Checkout latency and failure isolation are unaffected by policy evaluation; decisions happen seconds after commit through the same operational posture as the delivery worker.
2. **Once per order in release 1.** Decision rows are unique on order id. Re-evaluation as facts change (payment evidence arriving later) is an enforcement-milestone concern documented in the architecture authority.
3. **Terms gap measured honestly.** Checkout does not capture accepted-terms snapshots today, so every current order records `terms_not_snapshotted` among its reasons. This makes the enforcement prerequisite measurable instead of invisible: enforcement requires the checkout terms capture to exist first. Because reasons compose, operators can still read every other dimension (opt-in, stock, reservations, exceptions) from the same evidence.
4. **Payment truthfulness.** COD orders never require prepayment evidence. Prepayment methods require verified authoritative evidence plus a live provider; a payment-disabled environment is structurally ineligible rather than vacuously satisfied, exactly as the blueprint demands.
5. **No merchant-facing decision surface in shadow mode.** Shadow decisions have no operational meaning for merchants and exposing them would imply behavior that does not exist.

## Evidence matrix

| Requirement                                | Evidence                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine correctness across the input matrix | `confirmation-eligibility.spec.ts` 12/12: COD versus prepayment, payment-disabled environment never implies success, stale stock, exceptions, terms, input failure, full reason composition                                                                                                                                                                                     |
| Shadow recording on real orders            | `confirmation-shadow.integration.spec.ts` 8/8: real constraint-valid orders evaluated with composed reasons; opt-in narrows reasons; released reservations, governance flags recorded; idempotent under repeated passes; exactly one row under two concurrent evaluators; orphan events isolated without blocking healthy orders; evidence invisible to tenant actors under RLS |
| Feature gate safety                        | `confirmation-shadow.scheduler.spec.ts` 4/4: off never starts, enforced fails loudly, shadow cadence runs, no overlap, graceful drain                                                                                                                                                                                                                                           |
| Opt-in authorization and audit             | `confirmation-preferences.e2e.spec.ts` 5/5 under the restricted role: default opt-out, operations staff forbidden read/write, owner mutation persists with governed audit evidence, tenant isolation, malformed payloads rejected                                                                                                                                               |
| Both policies tested                       | the engine (policy itself) is exhaustively unit-tested; the shadow integration path is integration-tested. Enforcement does not exist, so there is no second behavior to verify — the gate test proves it cannot activate                                                                                                                                                       |

## Blueprint test-matrix mapping

The blueprint enumerates concurrent events, outside-hours orders, payment failure/retries/rejection/duplicate callbacks, stale stock, conflicting staff actions, reservation expiry, and paid orders needing intervention:

- **Concurrent events**: concurrent-evaluator race test proves exactly one decision row.
- **Stale stock / reservation expiry**: released and expired reservations produce `reservation_not_active`; the engine unit tests cover expiry shapes, integration covers the real released path.
- **Conflicting staff actions**: a staff confirmation or cancellation before evaluation releases reservations or removes actionability, which the facts record as ineligible with honest reasons rather than an error.
- **Payment failure/retries/rejection/duplicate callbacks**: these are payment-evidence states; the engine treats anything but verified authoritative evidence as absent, unit-tested across the payment input matrix. Release 1 checkout is COD-only, so live payment-callback flows do not exist yet; the input contract is tested, the integration is an enforcement-milestone concern.
- **Outside-hours orders**: confirmation eligibility is deliberately hours-independent — automatic commitment is a state transition, not an interruption. Preparation alerting after confirmation is the hours-gated piece, already implemented in P04. The engine has no hours input by design.
- **Paid orders needing intervention**: unresolved exceptions block automatic commitment regardless of payment state (unit-tested composition).

## Deliberate deferrals

- **Merchant-facing opt-in UI toggle**: the API surface is complete and audited; pilot operators can configure opt-in for measurement. A settings-surface toggle is deferred to the P06 UI workstream, where it belongs with the settings-consistency pass.
- **Checkout accepted-terms capture**: required for enforcement, measured honestly in shadow; implementing terms capture is part of the enforcement milestone, not shadow mode.
- **Decision visibility for operators**: shadow evidence is SQL-readable; an operator reporting surface is a P07 evidence-materials concern if needed for pilot analysis.

## Deployment and rollback

- Apply migration `20261225140000_confirmation_policy_shadow` through the approval flow, then RLS `103-confirmation-policy-policies.sql` in the ordered phase.
- Shadow mode activates only with `ORDER_CONFIRMATION_POLICY_MODE=shadow`; default off means deploying the code changes nothing.
- Rollback is configuration-only in every implemented mode.
