# Automotive catalog extension architecture (review document, not authoritative)

**Status:** proposal for review. Nothing here is implemented. Authoritative semantics
remain Domain G (`blueprints/70-domain-g-product-catalog-core.md`), Domain AO
(`blueprints/410-domain-ao-vehicle-fitment-compatibility.md`), and Domain AN
(`blueprints/400-domain-an-v2-v3-evolution-roadmap-governance.md`). This document
satisfies the WS5 investigation directive: correct domain ownership, validation,
filtering, merchant UX, storefront presentation, and migration strategy for the
automotive attribute set, with an explicit separation of product-level
classification, part-number assertions, and variant-level properties.

## 1. Method: classify before modeling

Domain G section 6 is the authoritative lens: every product-related attribute
belongs to exactly one of three categories, and miscategorization is the root
of most catalog corruption in aftermarket parts systems:

- **Structural** — essential product identity, uniform across all variants,
  required for comprehension. Stable over time.
- **Variant-defining** — distinguishes one sellable option from another;
  evaluated at customer selection time; affects _which item is bought_.
- **Descriptive** — informational, optional, must not influence downstream logic.

The single most important finding of this assessment: **most of the requested
capabilities are variant-defining, not product-structural**, and several of them
must never be allowed to become filtering facets without governance because they
are merchant-asserted rather than platform-verified. A secondary finding:
two of the requested capabilities are not attributes at all but operational
tooling (bulk import, duplication) and one is a governance channel (merchant
reference-data requests); modeling them as schema columns would be a category error.

## 2. Per-capability assessment

### 2.1 Brand and manufacturer

**Classification:** structural, product-level. A brake pad is a Bosch or a
no-name part regardless of which variant is selected; brand does not affect
which item is bought once the product itself is chosen.

**Ownership:** catalog domain (Domain G), tenant-owned data.

**Recommended model:** `Brand` as a first-class tenant-scoped reference entity,
not a free-text attribute:

```
Brand
  id          ULID
  tenantId    (null only for platform-curated global brands, if ever introduced)
  name        display form
  normalized  uppercase/trimmed comparison form
```

Rationale: aftermarket purchasing in Ethiopia is heavily brand-driven
(genuine Toyota vs. Bosch vs. unbranded), buyers filter by brand constantly,
and free text fragments into spelling variants within weeks. A reference entity
gives merchants a governed picklist with an "add brand" escape hatch that stays
tenant-local. Platform-curated global brands are explicitly _not_ required for
correctness and should not be built speculatively; the acquisition-strategy
document already establishes that reference data must be acquired, never invented.

**Validation:** required-or-absent product decision — recommend optional at
creation (much of the trade involves unbranded parts) but when present it must
reference a Brand row, never raw text. One brand per product. "Manufacturer"
is the same concept as brand for aftermarket purposes; do not model both —
the distinction (manufacturer vs. label) is meaningless for unbranded and
white-label goods that dominate the market.

**Filtering:** legitimate customer-facing filter facet. Index in search
projection as a keyword field when Elasticsearch is active; exact-match filter
in the PostgreSQL provider.

**Storefront:** brand shown on product cards and detail pages; absent brand is
rendered honestly as unbranded/absent, never inferred.

**Migration:** none required — new nullable relation; existing products are
simply brandless until merchants enrich them.

### 2.2 Genuine / OEM / aftermarket classification

**Classification:** structural, product-level — but with a critical precision:
this is a claim about the _product's provenance class_, which is categorically
different from `PartNumber.kind` assertions. Confusing the two is the most
dangerous modeling error available here, so they are separated deliberately:

- **Product provenance class** (this capability): what the merchant claims the
  product _is_ — genuine (sold as manufacturer genuine), OEM (original
  equipment supplier production, not necessarily dealer-channel), aftermarket
  (third-party production), or unclassified.
- **PartNumber assertions** (existing, Domain AO): cross-reference identifiers
  a merchant asserts the product _corresponds to_. An aftermarket filter can
  carry an OEM part number as an interchange reference without being a genuine
  part.

The same product can be `aftermarket` while carrying an `oem`-kind part number
assertion meaning "interchanges with OEM NN" — today `PartNumber.kind` already
strains under this ambiguity because `oem` describes number ownership, not
product provenance. Recommended reconciliation (design only): when provenance
is implemented, rename the display semantics of `PartNumber.kind` to
number-provenance vocabulary (`manufacturer-issued`, `aftermarket-issued`,
`interchange`) so the two axes can never collapse into each other. Data itself
needs no migration since the existing values already carry number semantics.

**Model:** closed enum column on Product, tenant-owned, merchant-asserted,
default `unclassified` — the platform must not pretend to verify authenticity:
`genuine` and `oem` are merchant claims with legal weight in dispute handling,
and the schema should treat them as assertions with the same honesty posture
as part numbers: attributable, auditable, never platform-endorsed.

**Validation:** enum only; no inference from part numbers, brand, or price.

**Filtering:** legitimate filter facet, but must render as "merchant-declared"
in storefront UI copy, not as a platform guarantee.

**Storefront:** provenance badge on detail page; unclassified rendered as
absence rather than a badge.

**Migration:** additive enum column defaulting to `unclassified`; no backfill —
inferring provenance from existing part numbers would be exactly the silent
inference Domain AO forbids in spirit.

### 2.3 Condition (new / used / refurbished)

**Classification:** variant-defining in general marketplaces, but **structural
product-level for this platform's catalog shape** — recommended decision
requires review. Rationale: a merchant selling both new and used instances of
the same part will almost always price, warrant, and describe them differently;
splitting them into variants of one product contaminates inventory, pricing,
and media semantics. Ethiopian parts trade practice treats "new", "used"
(selam/second-hand imports), and "refurbished/rebuilt" as distinct listings
with distinct buyer expectations. However, variant-level modeling is the
domain-correct answer if the same SKU-family is genuinely stocked in mixed
condition. **Recommendation: variant-level enum, because inventory, pricing,
and warranty all key off the variant already** — this keeps a single product
page able to offer new and used side by side, which matches how customers
compare. If review disagrees, the fallback of separate products is achievable
with zero schema change by convention alone, which argues for variant-level
as the lower-regret path.

**Model:** closed enum on Variant (`new` default-absent — do not force
classification on existing rows; absent means undeclared, never assumed new).

**Validation:** enum only. Refurbished carries no automatic warranty or quality
implication — those are separate attributes.

**Filtering:** legitimate facet.

**Migration:** additive nullable/optional enum; no backfill.

### 2.4 Warranty

**Classification:** descriptive at the display layer but **operationally
variant-level** because warranty terms vary by condition and provenance
(new genuine parts carry different terms than used ones).

**Important boundary:** warranty is currently a _representation-only_
capability. It must not be modeled as a fulfillment or returns obligation
until Domains AI–AL (returns/refunds) gain warranty-aware workflows. Storing
it as structured data now while no process consumes it invites the exact
"pretend data" anti-pattern the platform's honesty rules forbid.

**Model:** two fields on Variant, both optional: `warrantyDurationDays`
(integer) and `warrantyTerms` (short merchant-authored text). Deliberately
not a state machine, no claims workflow, no expiry computation. Display-only
contract copy must present it as merchant-declared terms.

**Validation:** non-negative integer, bounded text length. No legal-template
logic.

**Filtering:** NOT a filter facet (descriptive; meaningless to compare across
merchants without standardization).

**Migration:** additive nullable columns.

### 2.5 Packaging and selling units

**Classification:** variant-defining with pricing consequences — this is the
most architecturally entangled capability in the set because selling units
determine what a quantity of 1 _means_ in inventory, cart, and pricing.

**Ownership:** this is fundamentally a **pricing/inventory concern (Domains
J–M)**, not a display attribute. A merchant who sells brake pads per-piece or
per-axle-set is defining different sellable units, and inventory quantities,
reservation arithmetic, and price meaning all follow the unit.

**Recommended model (design only):** `sellingUnit` on Variant as a closed
vocabulary (`piece`, `pair`, `set`, `kit`, `box`, plus free-text-label escape
hatch bounded in length) with optional `unitsPerPackage` integer. Critical
rules:

- The unit is part of the variant's identity: changing it after inventory or
  orders exist is a semantic break, not an edit. Like SKU, it should be
  effectively immutable once operational state exists — correction path is a
  new variant.
- Cart, checkout, inventory, and price display must carry the unit through
  every quantity rendering ("2 sets" not "2").
- `unitsPerPackage` is descriptive metadata (helps buyers understand a "box
  of 10") but must never silently multiply inventory arithmetic.

**Filtering:** not a facet.

**Migration:** additive optional columns defaulting to implicit piece semantics,
which is what the current catalog effectively assumes; existing rows need no
backfill because piece-per-unit is the current de facto meaning.

**Dependency:** interaction with Domain J pricing assets must be reviewed
together — price-per-unit meaning is a pricing-domain statement.

### 2.6 Weight and dimensions

**Classification:** descriptive — with one operationally honest exception.

**Ownership:** catalog display data _until_ fulfillment shipping becomes
carrier-integrated. Today nothing computes shipping cost or feasibility from
weight/dimensions; storing them as structured columns now is defensible only
because buyers genuinely use size information for fitment-adjacent judgments
(body panels, glass) and merchants expect to record it.

**Model:** nullable numeric columns on Variant: `weightGrams`, `lengthMm`,
`widthMm`, `heightMm`. Fixed integer units eliminate unit-conversion ambiguity
entirely — the worst outcome in this space is a mixed-unit free-text field.

**Validation:** positive integers within absurdity bounds (e.g. weight under
500kg) purely as data-quality guards, not physics.

**Filtering:** not a facet in the near term. Range filtering over
merchant-self-reported measurements has low decision value and high
false-precision risk.

**Migration:** additive nullable columns.

**Forward note:** when fulfillment carrier integration arrives, these columns
are the natural migration source — but the fulfillment domain must re-validate
them at that boundary rather than trusting catalog display data.

### 2.7 Engine-specific compatibility

**Ownership:** fitment domain (Domain AO), not catalog attributes. This
capability is already fully analyzed in
`vehicle-reference-expansion-proposal.md` (WS4 artifact): engine specification
as a first-class reference entity, compatibility precision on edges, never
silent broadening of generation-level assertions. This document adopts that
proposal by reference and adds only one catalog-side note: engine-filtered
search requires the PostgreSQL search provider to join fitment through engine
spec at query time, and the Elasticsearch provider to materialize engine keys
into fit keys at index time — both are extensions of existing expansion
mechanics, not new architecture.

### 2.8 Merchant requests for missing reference data

**Nature:** governance channel, not catalog data. The audit found the merchant
UI dead-ends at "contact support" — a write-only embarrassment with no queue,
no SLA, and no auditability.

**Recommended model:** a `ReferenceDataRequest` entity owned by the platform
reference governance boundary (the same ownership as the WS4 catalog-reference
administration):

```
ReferenceDataRequest
  id           ULID
  tenantId     requesting tenant (attribution, never cross-tenant visibility)
  kind         vehicle | category | brand
  payload      structured freeform: asserted names/codes the merchant needs
  status       pending | accepted | declined | fulfilled
  resolution   platform actor note with governance reason
  audit        platform audit events on every transition
```

**Key semantics:**

- Requests are merchant-visible exactly as their own (tenant isolation),
  platform-visible globally for triage.
- Acceptance does not create reference data automatically — the platform
  operator verifies correctness first (the acquisition strategy forbids
  inventing vehicle data). The request queue is input to curation, not a data
  source.
- Fulfillment links the request to the created reference row so merchants see
  their request land; decline requires a reason.
- No SLA machinery, no notification fanout in v1 — the queue surface in
  platform-admin is sufficient while volume is low.

**Filtering/UX:** merchant surfaces (fitment picker, classification picker,
brand picker) gain a "request missing …" escape action replacing the
contact-support dead end. Platform-admin gains a triage queue next to the
reference management surfaces built in WS4.

### 2.9 Bulk import and product duplication

**Nature:** operational tooling. Neither requires schema change; both require
workflow design, and bulk import requires substantially more than it appears.

**Product duplication (smaller, recommended first):**

- Server-side clone operation in the catalog domain: copy product shell,
  variants (with new generated SKUs or suffixed SKUs requiring merchant edit
  before publish), classification, fitment edges, and part-number assertions —
  because duplicated parts genuinely share compatibility. Media associations
  are copied as new association rows referencing the same in-tenant media
  assets; duplication must never re-upload bytes or clone asset rows, since
  the imagery of the source part genuinely depicts the same physical part.
- Inventory is never copied: the clone starts untracked, consistent with the
  WS3 availability posture — a duplicated product has no implied stock.
- The clone lands as a draft with honest provenance in the audit trail
  (created-by-duplication-of-X), never published automatically.

**Bulk import (larger, defer until single-item flows stabilize):**

The correct shape is an **asynchronous governed job**, never a synchronous
multi-write endpoint:

1. Upload a structured file (CSV/XLSX template with defined columns) creating
   an import job row with the original file retained as evidence.
2. Server validates row-by-row into explicit per-row results (valid / invalid
   with reasons) — validation reuses the exact same catalog mutation contracts,
   never a parallel validation implementation.
3. Execution applies rows in dependency order through the same service paths
   as interactive creation, so audit, inventory initialization semantics, and
   authorization are identical by construction.
4. Partial failure is the normal case: per-row outcomes are inspectable,
   successful rows are not rolled back, and the job report is durable.
5. Reference data (vehicles, categories, brands) is never created by import —
   imports reference existing rows only, with unresolved references failing
   validation honestly and feeding the merchant request channel.

Non-negotiable constraints: imports are tenant-scoped with no platform
cross-tenant tooling in v1; rate and size bounded; idempotent re-submission
protection via job-level idempotency keys; the file format is versioned.

## 3. Cross-cutting decisions requiring review

1. **Variant vs product level for condition** — this document recommends
   variant-level on regret-minimization grounds but it is the most debatable
   call in the set.
2. **Selling-unit immutability** — enforcing immutability after operational
   state exists is correct but adds merchant friction; the alternative
   (governed correction workflow) is more machinery.
3. **Provenance copy semantics** — "merchant-declared" framing in storefront
   copy is a trust-positioning decision, not just UI text.
4. **Sequencing** — recommended order given dependencies and regret:
   (a) brand entity (independent, high buyer value);
   (b) provenance enum (independent, small);
   (c) merchant reference-data request channel (unblocks the honest escape
   hatch everywhere else);
   (d) product duplication (merchant-operational value, no schema risk);
   (e) condition/warranty/weight/dimensions as one variant-attribute batch;
   (f) selling units — deliberately last, because it is the only capability
   that touches inventory/cart/pricing meaning and should land after Domain J
   pricing exists;
   (g) bulk import last, after single-item flows stabilize.
5. **None of this is implementable speculatively** — each batch requires its
   own blueprint amendment review per Domain AN governance before contracts,
   migration, and UI work begins.

## 4. What this proposal deliberately avoids

- No attributes-as-schemaless-JSON expansion. The current `attributes` JSON
  contract stays exactly as flexible as it is; everything in this proposal is
  typed columns or reference entities because filtering, validation, and
  display all require semantics the JSON bag cannot enforce. The price/stock
  hint lesson from the inventory audit is directly applicable: unstructured
  interim storage becomes de facto truth and diverges silently.
- No inference anywhere: provenance is not derived from part numbers, brands
  are not derived from names, condition is never assumed, and compatibility is
  never widened by engine or attribute matching.
- No platform verification theater: merchant-declared provenance and warranty
  are presented as merchant declarations end to end.
