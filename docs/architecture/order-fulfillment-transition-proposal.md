# Order and fulfillment transition matrix — test-first proposal

**Status: proposal only. Nothing in this document is enforced. No new domain
policy takes effect without explicit operator approval.**

Prepared for Iteration 03, in response to the seven verified terminal orders
that carry no fulfillment evidence. It documents the matrix as enforced
today, the evidence gap precisely, and a test-first path for any future
enforcement decision.

## 1. What is enforced today

### 1.1 Order lifecycle (authoritative)

Enforced in `order.repository.ts` `validateStatusTransition`, inside one
transaction with an optimistic guarded write on `(status, version)`:

| From | Allowed targets | Additional guards |
|---|---|---|
| `pending` | `confirmed`, `cancelled` | cancellation releases active reservations |
| `confirmed` | `in_progress`, `cancelled` | cancellation blocked while any fulfillment is active |
| `in_progress` | `shipped`, `cancelled`, `failed` | same cancellation guard |
| `shipped` | `completed`, `failed` | `completed` requires a recorded collection for cash-on-delivery orders |
| `completed` | — terminal | |
| `cancelled` | — terminal | |
| `failed` | `pending` | retry path |

Race control: the transition commits only if the order is still in the
validated state and version; concurrent transitions fail closed with
`ConflictException`. Every attempt, success or failure, writes
`orderTransitionAudit` with the actor, reason and correlation reference.
Failure rows record a sanitized classification (`http_409` and similar),
never raw internals.

### 1.2 Fulfillment lifecycle (authoritative)

Enforced by `isValidFulfillmentStatusTransition` in the shared contract, per
method:

| From | Carrier delivery | In-store pickup |
|---|---|---|
| `created` | `processing`, `cancelled` | `processing`, `cancelled` |
| `processing` | `packed`, `cancelled` | `packed`, `cancelled` |
| `packed` | `dispatched`, `cancelled` | `ready_for_pickup`, `cancelled` |
| `ready_for_pickup` | — | `completed`, `cancelled` |
| `dispatched` | `completed` | — |
| `completed` | — terminal | — terminal |
| `cancelled` | — terminal | — terminal |

Fulfillments compose per-line quantities (`items` with `orderItemId` +
`quantity`), so partial and split fulfillment are first-class: one order may
have several fulfillments covering disjoint or overlapping-in-time subsets
of its lines. Cancellation of a fulfillment reverses its allocations through
the inventory reversal path.

### 1.3 Dead code warning

`apps/api/src/modules/orders/guards/order-transition.guard.ts` exports
`OrderTransitionGuard` with a **different** matrix using `processing` and
`delivered` states that do not exist in the live vocabulary. It is not wired
into any controller. Its presence invites future misuse; removal or
reconciliation should accompany any enforcement work. No behavior depends on
it today (verified by repository-wide reference search).

## 2. The evidence gap, precisely

Order statuses `in_progress`, `shipped` and `completed` are claims about
physical progress, yet nothing in the order transition path requires
fulfillment evidence:

- An order can go `confirmed → in_progress → shipped → completed` with zero
  fulfillment rows, zero allocated units, zero dispatch evidence.
- Seven production-fixture orders are terminal today with no fulfillment
  records. Their inventory was never allocated or released through the
  fulfillment path; reservation conversion bookkeeping could not run for
  them (the conversion defect fixed in this program was downstream of
  exactly this shape).
- The presentation layer now renders this honestly ("Order marked complete.
  Delivery record unavailable.") instead of asserting delivery from the
  order flag.

The gap is not a validation oversight in one function; it is a missing
**relationship invariant** between two independently governed lifecycles.

## 3. Why naive enforcement is wrong

A simplistic rule such as "shipped requires a fulfillment" breaks legitimate
operations that the current model deliberately supports:

- **Partial fulfillment**: only some lines are ready; the rest ship later.
  The order-level status cannot represent per-line truth.
- **Split shipments**: two carriers, two days, one order.
- **Explicit pickup handover without carrier**: the pickup flow completes
  through `ready_for_pickup → completed` with no dispatch at all, so
  order-level `shipped` is already a lie for pickup orders today.
- **Replacement and failed delivery**: a dispatched fulfillment can fail
  and be re-attempted as a new fulfillment while the order itself never
  moves backwards.

The order status is a customer-visible summary; the fulfillment records are
the physical truth. Any enforcement must derive the summary from the truth,
not constrain the truth to fit the summary.

## 4. Proposed matrix (not approved, not enforced)

### 4.1 Transition eligibility derived from fulfillment quantities

Proposal: order-level physical transitions become **eligibility-checked**
against aggregate fulfillment quantities rather than forbidden or automatic:

| Order transition | Proposed eligibility |
|---|---|
| `confirmed → in_progress` | at least one live fulfillment exists covering any quantity, **or** operator override with mandatory reason (see 4.3) |
| `in_progress → shipped` | for carrier orders: every ordered unit is either dispatched or delivered across live fulfillments, or explicitly excluded by a cancelled fulfillment; for pickup orders: this transition is not applicable at all (see 4.2) |
| `shipped → completed` | every ordered unit is delivered (carrier) or handed over (pickup completion), and payment/collection requirements already enforced today remain |
| any → `cancelled` | unchanged: blocked while fulfillments are active; cancellation cascades are explicit per fulfillment |
| `shipped/in_progress → failed` | unchanged, plus the failed reason taxonomy in 4.4 |

### 4.2 Pickup handover without carrier

Pickup orders never "ship". Proposal: the order lifecycle gains no new
states; instead the transition validator becomes method-aware. An order
whose fulfillments are all `in_store_pickup` moves
`in_progress → completed` directly, with eligibility = all units handed
over through pickup completion. Mixed-method orders (some lines carrier,
some pickup) complete when both evidence kinds are satisfied per unit.

### 4.3 Partial, split, replacement and returns

- **Partial**: order stays `in_progress` until all units are covered; the
  summary derivation counts units, not fulfillments.
- **Split**: multiple fulfillments per order already work; no change.
- **Replacement**: a failed delivery creates a replacement fulfillment for
  the same lines; eligibility counts quantities across non-cancelled
  fulfillments, so the replacement re-satisfies them. Requires a
  `replacement` fulfillment creation reason and a link to the failed
  fulfillment for audit.
- **Returns**: out of scope for enforcement. Returns are post-terminal
  evidence and need their own domain concept (return authorization,
  restocking decision, refund linkage). Recommendation: do not fold returns
  into the order status lifecycle at all.

### 4.4 Failure taxonomy

Today `failed` is a single bucket. Proposal: failure reasons become a closed
set (`customer_unreachable`, `delivery_rejected`, `address_invalid`,
`payment_failed`, `other` with mandatory free text), recorded on the
transition audit, so failed-delivery analysis does not require parsing free
text.

### 4.5 Authorization and overrides

- Eligibility checks apply to tenant actors. Any override path requires the
  operator's explicit decision on which permission may override
  (`act:orders` vs a new grant) and overrides always write the reason into
  immutable audit.
- No customer-initiated transition is affected: customers can only cancel,
  and only before processing, unchanged.

### 4.6 Race conditions and replay

- Eligibility evaluation must happen **inside the same transaction** as the
  guarded write, reading fulfillment quantities under the transaction's
  snapshot. A fulfillment completing concurrently with the order transition
  must serialize on the order row or fail closed.
- Replay safety: transition requests already carry correlation references;
  replays of the same transition are idempotent by the guarded write. The
  proposal adds no new externally visible mutation.

## 5. Test-first plan

If enforcement is approved, tests are written in this order before any
implementation, each red first:

1. **Matrix pinning**: unit tests of `validateStatusTransition` extended
   with method-aware cases (pickup never ships; mixed orders).
2. **Eligibility integration**: fixture orders with (a) no fulfillments,
   (b) partial coverage, (c) full coverage, (d) split carrier fulfillments,
   (e) pickup-only, (f) replacement after failed delivery — asserting which
   order transitions are permitted or refused, with exact refusal copy.
3. **Concurrency**: two concurrent transitions, one committing; concurrent
   fulfillment completion vs order completion; the loser fails closed with
   no partial write (verified by audit row count).
4. **Replay**: the same transition request twice produces one audit row and
   one status history row.
5. **Payment interplay**: COD completion still requires recorded collection;
   eligibility never weakens the existing collection guard; online-paid
   orders derive payment evidence from coverage projection only.
6. **Regression on the seven legacy orders**: enforcement must not rewrite,
   block reads of, or mislabel existing terminal orders. They remain
   exactly as recorded, rendered with the honest unavailability copy added
   in this program.

## 6. Migration considerations (only if approved)

- Existing orders in `in_progress`/`shipped` at activation time need a
  one-time classification read: which have fulfillment evidence and which
  do not. No mutation; the read informs whether a grace period or operator
  review queue is warranted.
- The dead `OrderTransitionGuard` should be removed in the same change to
  eliminate the contradictory matrix.

## 7. Decision required from the operator

1. Approve or reject eligibility enforcement in principle.
2. If approved: the override permission model, the failure taxonomy values,
   and whether pickup-only orders may skip `shipped` (recommended) or must
   pass through it.
3. Activation timing relative to the existing in-flight orders.
