# Confirmation policy architecture

Status: Release 1 implements the decision engine and shadow-mode recording only. Nothing in this document alters real order behavior; manual merchant confirmation remains the only confirmation path until enforced mode is separately approved and verified.

## Purpose

The blueprint requires instant confirmation to be a feature-gated eligibility decision with reasons, starting in shadow mode: the platform records what the policy would decide for every order without altering real orders. This document defines the decision contract, the eligibility inputs, the shadow integration, and the enforcement seam.

## Decision contract

The policy is a pure function over assembled facts:

```
decideConfirmationEligibility(facts) -> { decision: 'eligible' | 'ineligible', reasons: ReasonCode[] }
```

Facts are assembled per order at evaluation time; the engine itself performs no IO. Every ineligible decision carries at least one machine-readable reason code, and an eligible decision carries the empty reason set. Reason codes are the contract surface: they are how operators understand what shadow mode would have done, how merchants will eventually understand partial outcomes, and how the rollout fallback is explained.

Reason codes:

| Code                            | Meaning                                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `merchant_not_opted_in`         | The tenant has not explicitly opted in to automatic confirmation.                                                              |
| `stock_not_reliably_tracked`    | One or more lines lack reliable tracked stock: untracked inventory, missing inventory item, or a stock correction outstanding. |
| `reservation_not_active`        | One or more lines lack an active successful reservation at evaluation time.                                                    |
| `payment_required_not_verified` | The payment method requires verified payment evidence before confirmation and none exists.                                     |
| `unresolved_exception`          | An unresolved exception exists on the order or tenant (governance hold, fraud review).                                         |
| `terms_not_snapshotted`         | The accepted-terms snapshot required for automatic commitment is absent.                                                       |
| `evaluation_input_missing`      | A fact required for evaluation could not be assembled; the policy fails closed.                                                |

Payment evidence is never inferred from redirects, client assertions, or the mere existence of a payment session; only authoritative verified evidence counts. A payment-disabled environment must never imply payment success: when no payment provider is configured, methods requiring prepayment are structurally ineligible rather than silently satisfied.

## Eligibility inputs

1. **Merchant opt-in.** Tenants opt in explicitly through tenant settings (`act:settings`). Opt-in is never inferred from behavior and never defaults on. Shadow mode records the decision regardless of opt-in state so rollout analysis can measure what enforcement would do per tenant.
2. **Reliable tracked stock.** Every order line must resolve to a tracked inventory item whose quantities are authoritative. Lines whose stock state cannot be verified fail closed.
3. **Successful reservation.** Every line carries an active inventory reservation at evaluation time; the reservation is proof the stock commitment succeeded. Expired or released reservations make the order ineligible — confirmation cannot commit stock the order no longer holds.
4. **Valid terms.** Automatic commitment requires a snapshot of the terms the buyer accepted. The checkout surface does not capture terms snapshots yet; the engine treats absence as ineligible with `terms_not_snapshotted` so the gap is measured honestly rather than bypassed. Enforcement requires the checkout terms capture to exist first.
5. **No unresolved exception.** Platform governance holds and fraud review states block automatic commitment. The input is structural in release 1 (tenant-level governance flags), with order-level exceptions reserved for the enforcement milestone.
6. **Verified payment when required.** Cash-on-delivery orders collect at handover and do not require prepayment evidence for confirmation. Methods requiring prepayment require verified coverage evidence; the engine must preserve the payment/acceptance/preparation/handover/settlement distinction and never treat confirmation as payment or fulfillment.

## Shadow-mode integration

Shadow evaluation consumes the durable order event stream rather than hooking checkout synchronously: checkout latency and failure isolation are never affected by policy evaluation. A bounded scheduler pass scans for `order_created` events lacking a decision row and evaluates each in a short transaction:

- fact assembly reads the order, its items, reservations, inventory state, tenant opt-in, and governance flags;
- the pure engine decides;
- exactly one decision row per order is written (idempotent by unique constraint) with the decision, reason codes, the fact snapshot, and the policy version;
- per-order failures are isolated exactly like event fanout: one poisoned order never blocks the backlog.

Decisions are append-only audit evidence. They are platform-internal in release 1: no merchant-facing surface exists because shadow decisions have no operational meaning for merchants yet.

## Feature gate

`ORDER_CONFIRMATION_POLICY_MODE` is `off` (default), `shadow`, or `enforced`. In `off` the scheduler does not start. In `shadow` decisions are recorded and nothing else happens. `enforced` is not implemented in release 1: the mode exists in the vocabulary so configuration validation can fail loudly on it rather than silently half-enforcing. Rollback is configuration-only in both implemented modes.

## Enforcement seam (not implemented in release 1)

The design preserves the enforcement path without committing to it:

- the decision engine is pure and already complete, so enforcement is wiring rather than redesign;
- enforcement would transition eligible orders pending to confirmed through the same guarded repository method the merchant action uses, never through a separate write path;
- automatic confirmation sends a preparation alert through the notification channels and never creates fulfillment implicitly;
- per-merchant independent evaluation for mixed baskets is inherent: decisions are per order, and checkout already splits orders per merchant;
- recovery paths (pending-payment expiry, late payment, rejection after payment, refunds, pickup no-shows) are order-lifecycle transitions the guarded repository already owns; enforcement must route through them rather than around them.

## Measurable outcomes and rollout review

Shadow mode exists to produce evidence, not just records. The comparison harness `tooling/shadow-confirmation-outcomes.mjs` reads decision rows and joins them to the merchant actions that actually happened, producing:

- the agreement matrix: eligible/confirmed, eligible/declined-or-expired, ineligible/confirmed, and their pending counterparts;
- the reason-code histogram showing which gaps dominate;
- merchant confirmation latency (median, p95) as the baseline automatic confirmation must beat to add value;
- evaluation latency after order creation, confirming the event-driven path stays timely.

The harness is read-only and requires a recorder-grade connection because decision rows are platform-internal evidence invisible to the web role. Run it per environment before any enforcement conversation; the decision rule is documented in the report itself: enforcement is justified only when eligible divergence is explainable and ineligible-confirmed rows are dominated by reason codes the enforcement milestone removes.

Non-mutation is enforced structurally and verified explicitly: the evaluator writes exactly one append-only decision row per order and never touches order, payment, inventory, or fulfillment state. `confirmation-shadow.integration.spec.ts` snapshots every operational table before and after evaluation and asserts bit-identical state.

## Outstanding gaps before enforcement

1. **Terms capture.** Checkout does not snapshot the terms version the buyer accepted, so every decision carries `terms_not_snapshotted` and every order is structurally ineligible today. The enforcement milestone requires checkout-side capture first; the reason histogram measures the gap honestly in the meantime.
2. **Order-level exceptions.** Governance input is tenant-level in release 1; per-order fraud or review flags are enforcement-milestone scope.
3. **Re-evaluation.** Decisions evaluate once shortly after creation. Facts that change later (reservation release, late opt-in) do not revise the decision; enforcement needs either re-evaluation or point-in-time commitment semantics decided explicitly.
4. **Prepayment evidence.** Only cash-on-delivery exists in release 1, so verified-payment inputs are structural rather than exercised.

## Data model

- `tenant_confirmation_preferences`: per-tenant opt-in state, mutated through tenant settings with audit.
- `order_confirmation_decisions`: append-only shadow evidence — order, tenant, decision, reason codes, fact snapshot, policy version, evaluation timestamp. Unique on order id: release 1 evaluates once per order shortly after creation; re-evaluation as facts change is an enforcement-milestone concern.

## Authorization

- Opt-in mutation requires `act:settings` and is audited through tenant settings audit.
- Decision rows are written by the internal system actor only; reads are platform-internal in release 1.
- No buyer personal data beyond order references enters decision rows; fact snapshots contain identifiers, quantities, and boolean states, never contact details.
