# Blueprint Domain AO — Vehicle Fitment & Part Compatibility

**(Authoritative Source of Truth)**

---

## 1. Purpose and Authority

This blueprint defines the **structural semantics governing vehicle fitment and part compatibility**.

Its purpose is to:

- Define what fitment means and who may assert it
- Establish vehicles, part numbers, and compatibility as first-class accountable data
- Separate compatibility truth from discovery convenience
- Guarantee that fitment claims shown to buyers are explicit, inspectable, and owned

This document is **authoritative**.
Any implementation that violates these rules is **non-compliant by definition**.

---

## 2. Core Concept: What Fitment Represents

### 2.1 Authoritative Definition

**Fitment** represents a **declared, accountable assertion that a specific catalog product is compatible with a specific vehicle definition**.

Fitment answers exactly one question:

> Which vehicles is this part asserted to fit, by whom, and on what evidence?

Fitment is:

- **Declared** — asserted by an accountable actor, never inferred
- **Directional** — "part X fits vehicle Y" carries no implication about any other part or vehicle
- **Attributable** — every compatibility edge records who asserted it and when

Fitment is **not a search heuristic, a similarity score, or a recommendation**.

---

### 2.2 What Fitment Is NOT

Fitment is not:

- A search ranking signal derived from text similarity
- A behavioral inference ("customers also bought")
- A guarantee of availability, price, or deliverability
- A warranty or quality certification
- A substitute for the buyer's own verification responsibility as stated at point of sale

If fitment is used to answer _what is in stock_, _what does it cost_, or _what will arrive when_, the model is broken.

---

## 3. The Vehicle Model

### 3.1 Vehicle Definitions Are Shared Reference Data

A **vehicle definition** is a platform-governed reference entity describing a class of vehicles precisely enough for compatibility decisions:

- **Make** (e.g., Toyota)
- **Model** (e.g., Corolla)
- **Generation or chassis code where applicable** (e.g., E120)
- **Production year range** (inclusive bounds)
- **Market or regional variant where it changes compatibility** (e.g., Ethiopian fleet import differences)

Rules:

- Vehicle definitions are **platform reference data**, not tenant-owned rows. Two sellers must never duplicate the same vehicle under different spellings.
- Vehicle definitions are append-evolving: corrections create new or refined definitions rather than rewriting history that compatibility assertions already reference.
- A vehicle definition carries **no inventory, price, or commercial meaning**.

### 3.2 Buyer Vehicles Are Customer-Scoped Selections

A buyer's "my vehicle" is a **customer-scoped reference to a shared vehicle definition**, optionally with a specific year within the definition's range. It is a selection convenience, not a new vehicle type.

Rules:

- Buyers may save multiple vehicle selections.
- Guest buyers may hold a vehicle selection in browser-bound state with the same honesty rules as guest carts: it is convenience state, not identity.
- A buyer vehicle selection never creates compatibility edges.

---

## 4. Part Numbers and Interchange

### 4.1 Part Numbers Are First-Class Identifiers

A **part number** is a first-class value object attached to a product or variant, with a declared kind:

- **OEM number** — the vehicle manufacturer's own part number
- **Aftermarket manufacturer number** — the parts manufacturer's catalog number
- **Interchange or cross-reference number** — an asserted equivalence to another part number

Rules:

- Part numbers are normalized for comparison (case, separators) but **stored as asserted** for accountability.
- Multiple part numbers of different kinds may attach to one product.
- Part numbers are merchant-asserted facts about their own catalog items.

### 4.2 Interchange Is Asserted, Never Derived

An interchange assertion ("aftermarket number X crosses to OEM number Y") is compatibility evidence **only when an accountable actor declares it**. The platform must not synthesize interchange edges from string similarity, co-occurrence, or search behavior.

---

## 5. Compatibility Assertions

### 5.1 Ownership and Authority

Every compatibility edge is owned by **exactly one accountable actor**:

- **Merchant-asserted**: the selling tenant declares fitment for products they sell. This is the default and primary source.
- **Platform-asserted**: platform operators may declare fitment from verified reference data, marked distinctly.

Rules:

- Merchants may only assert fitment for products within their own tenancy, enforced at the same RLS boundary as all tenant catalog data.
- Every edge records its source (merchant or platform), the asserting identity, and timestamps.
- Edges may carry an optional evidence note or reference in structured form. Free-text marketing claims are not evidence.

### 5.2 Fitment Specificity

A compatibility edge may target:

- A vehicle definition as a whole, or
- A vehicle definition constrained to a year sub-range or variant note, when the part fits only part of the definition's span

Edges must never silently broaden: an edge asserted for 2003–2005 must not display as fitting the full 2000–2007 generation.

### 5.3 Negative Assertions

A merchant may declare explicit **exclusions** ("fits the generation except the facelift variant"). Exclusions are first-class edges with the same accountability. When positive and negative edges conflict for the same product and vehicle scope, the exclusion wins and the conflict is surfaced to the asserting merchant rather than silently resolved.

---

## 6. Buyer-Facing Truth Rules

### 6.1 What the Storefront May Say

Buyer surfaces may present fitment in exactly these honest forms:

- **"Fits your vehicle"** — a declared positive edge exists covering the buyer's selected vehicle
- **"Does not fit your vehicle"** — only when a declared exclusion explicitly covers it
- **"Compatibility not confirmed"** — the absence of edges. This is the default state and must be visually neutral, never styled as a negative verdict

The absence of fitment data is **never evidence of incompatibility**. Most catalog items will carry no edges initially, and buyers must not be misled by that.

### 6.2 Verification Responsibility

Buyer-facing fitment displays must carry the standing notice that fitment is seller-declared compatibility information and the buyer retains final verification responsibility, consistent with the marketplace division of responsibility in the published policies.

### 6.3 Filtering and Discovery

- Buyers may filter catalog and search results to items with declared fitment for a selected vehicle.
- Fitment filtering is **restrictive, never expansive**: it narrows to declared matches and must label the excluded remainder as unconfirmed rather than incompatible.
- Search indexing may project declared fitment edges as filterable facets, subject to all Domain T invariants: edges are explicit data, so indexing them reconstructs nothing hidden.

### 6.4 Search Projection Semantics (Implemented Boundary)

The projection translates relational edge truth into keyword-filterable discovery facts under these rules:

- **Year expansion.** Each edge expands into `vehicleId:year` keys for every year it covers within the vehicle definition span. A buyer who supplies a model year therefore filters exactly; subrange edges never broaden silently inside discovery any more than they may in evaluation.
- **Horizon cap.** Open-ended vehicle spans (the year-2100 sentinel) expand only through a bounded horizon past the indexing date rather than to 2100. Buyers cannot meaningfully filter by model years that do not yet exist, and documents must not inflate. Years beyond the horizon match after future reindexes; PDP evaluation is unaffected because it reads the authoritative rows directly.
- **Exclusion precedence at projection time.** Year keys covered by both a positive and an exclusion edge are subtracted from the positive projection, so discovery filtering stays a pure keyword operation and can never contradict the evaluation rule that exclusions win.
- **Yearless exclusion semantics.** A buyer who has not supplied a model year is protected only from products whose exclusion edges cover the vehicle's entire expandable span. Partial exclusions never hide a product from yearless filtering, because it still fits other years of the same vehicle.
- **Staleness posture.** Restrictive fitment filtering reflects the last completed reindex, exactly like every other discovery fact (Domain T section 6). PDP evaluation, Tier-2 relatedness, and buyer-facing fitment states always read the authoritative relational rows and are correct immediately after a declaration changes.
- **Restrictive, never expansive.** The filter activates only at the buyer's explicit choice, and its copy states that unconfirmed products are hidden by the filter rather than incompatible.

---

## 7. Relationship to Tiered Relatedness

Fitment is the authoritative foundation for vehicle-relative related items:

- **Tier 1** (taxonomy siblings) remains implemented and unchanged.
- **Tier 2** relatedness — "other parts for your vehicle" — derives exclusively from declared fitment edges sharing the buyer's vehicle, rendered through authoritative catalog reads with the same degradation rules as Tier 1.
- **Tier 3** behavioral or similarity-based inference remains excluded from fitment semantics. If behavioral signals are ever adopted, they must be visually and architecturally separated from declared fitment and may never wear the "fits" language.

---

## 8. Data Integrity and Audit

- Compatibility edges are tenant-scoped relational data subject to the same RLS posture as the catalog: merchants write only within their tenancy; public reads expose only edges for published, visible products.
- Edge creation, modification, and deletion emit audit evidence consistent with catalog governance.
- Historical edges are never rewritten silently: corrections supersede, preserving what was asserted when an order or buyer decision relied on it.

---

## 9. Explicit Non-Goals

This domain does not attempt to:

- License or mirror proprietary industry fitment databases (e.g., ACES/PIES or TecDoc) as a data source. Import adapters may be considered later, but the accountability model here is prerequisite regardless of data origin.
- Guarantee fitment correctness. The platform guarantees accountability and inspectability of assertions, not their mechanical truth.
- Replace taxonomy classification. Fitment and taxonomy are orthogonal: taxonomy says what a part _is_, fitment says what it _fits_.

---

## 10. Compliance Invariants

Any implementation of this domain must satisfy all of the following:

1. Every compatibility edge has exactly one accountable asserting actor and tenant-scope enforcement.
2. No compatibility edge is ever created by inference, string matching, or behavioral analysis.
3. Buyer surfaces distinguish declared fit, declared exclusion, and unconfirmed absence as three visually and semantically separate states.
4. Vehicle definitions are shared platform reference data, never duplicated per tenant.
5. Fitment filtering narrows discovery without labeling unconfirmed items as incompatible.
6. Indexing projects only declared edges and remains non-authoritative per Domain T.
7. Related-items surfaces built on fitment read through the authoritative catalog and degrade independently of search availability.
