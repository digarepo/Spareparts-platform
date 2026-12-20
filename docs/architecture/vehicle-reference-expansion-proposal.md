# Vehicle reference expansion proposal (review document, not authoritative)

**Status:** proposal for review. Nothing here is implemented. The authoritative
fitment semantics remain Domain AO (`blueprints/410-domain-ao-vehicle-fitment-compatibility.md`).

## 1. Problem framing

The current `Vehicle` definition (make, model, generation, yearStart, yearEnd,
marketVariant) is sufficient for coarse generation-level fitment but cannot
express the compatibility precision the Ethiopian market actually needs:

- The same model generation ships with multiple engines, and many parts
  (filters, belts, ignition, injection, cooling) are engine-specific, not
  generation-specific.
- Chassis/model codes (e.g. `E120`, `KUN26`, `ZRE152`) are the vocabulary
  merchants and buyers actually use when identifying vehicles in this market.
- Fuel type and displacement distinguish otherwise identical definitions.
- The fleet is dominated by parallel imports from several markets (Gulf,
  European, Asian, North American), so market variant affects compatibility
  more often than in single-market economies.

## 2. Design constraints inherited from Domain AO

- Definitions are platform reference data, append-evolving; corrections never
  rewrite rows that edges reference.
- Edges must never silently broaden: precision added later must not change the
  meaning of existing generation-level assertions.
- Empty-string sentinels make "unspecified" a single comparable value; the
  unique constraint over the full definition tuple prevents duplicates.
- Fitment is declared, never inferred. Richer vehicle attributes must not
  become a compatibility inference engine.

## 3. Proposed model

### 3.1 Separate vehicle definition from engine specification

The key architectural decision: engine is **not** a scalar attribute of the
vehicle definition. One generation spans several engines, and one engine
spans several generations (across even models and makes). Modeling options:

**Option A — scalar columns on Vehicle (rejected).** `engineCode`,
`displacementCc`, `fuelType` as nullable columns. Forces one vehicle row per
engine variant, exploding the definition space and fragmenting generation-level
edges across near-duplicate rows.

**Option B — first-class EngineSpec entity (proposed).**

```
EngineSpec
  id              ULID
  engineCode      string        -- manufacturer engine family/code, e.g. "1ZZ-FE"
  displacementCc  integer?
  fuelType        enum-ish      -- petrol | diesel | hybrid-petrol | hybrid-diesel | electric | lpg (string-governed like other status codes)
  aspiration      string?       -- turbocharged, naturally-aspirated; free but governed vocabulary
  cylinders       integer?
  notes           string?
```

```
VehicleEngine           -- platform reference join, append-only
  vehicleId     -> Vehicle
  engineSpecId  -> EngineSpec
  yearStart     integer?        -- optional narrower span within the vehicle span
  yearEnd       integer?
  marketVariant string sentinel -- optional restriction when the pairing is market-specific
```

Vehicle itself gains only:

```
Vehicle additions
  chassisCode     string sentinel -- e.g. "ZRE152"; distinct from generation
                                   label because merchants match on chassis code
```

`generation` remains the marketing/generation label (E120); `chassisCode` is
the precise identifier. In practice they often coincide for Toyota but diverge
for many makes; keeping both preserves honesty without forcing a false
equivalence.

### 3.2 Compatibility precision on edges, not vehicles

FitmentEdge gains optional narrowing:

```
FitmentEdge additions
  engineSpecId  -> EngineSpec?   -- "fits this vehicle with this engine only"
```

Rules preserving the no-silent-broadening invariant:

- An edge without engineSpecId means "asserted for the vehicle definition as a
  whole" (current semantics, unchanged).
- An edge with engineSpecId is narrower and displays exactly that way.
- Edges never migrate automatically when engine data arrives; existing
  assertions keep their original meaning. Merchants may refine their own
  assertions explicitly.
- A buyer filtering by vehicle + engine sees: edges exactly matching their
  precision, plus vehicle-wide edges labeled as applying to the whole
  definition (never silently re-interpreted as engine-confirmed).

### 3.3 Compatibility precision honesty ladder

Buyer-facing precision levels, strongest first:

1. fits this vehicle with this engine (edge carries engineSpecId)
2. fits this vehicle definition as a whole (current generation-level edge)
3. compatibility not confirmed (no edge) — never shown as incompatible

## 4. Governance and migration strategy

- EngineSpec and VehicleEngine are platform reference data under
  `act:fitment-reference` governance with mandatory reasons and audit events,
  same as vehicles. No new permission family needed.
- Schema additions are purely additive: new tables plus nullable/sentinel
  columns; zero rewriting of existing rows; no backfill of engine relationships
  without reviewed source data (see reference-data acquisition strategy).
- Merchant UX: engine selection appears as an optional narrowing step after
  vehicle selection, only when the chosen vehicle has known engine pairings.
  Merchants can always assert generation-level fitment exactly as today.
- Open question for review: whether displacement/aspiration/cylinders earn
  their keep versus engineCode alone. Engine codes in practice encode these
  attributes for the makes dominant in Ethiopia; the extra columns are cheap
  but must not become unmaintained decoration.

## 5. What this proposal deliberately excludes

- No automatic inference of fitment from engine sharing across vehicles.
- No OEM/interchange synthesis (already forbidden by Domain AO).
- No vehicle trimming by VIN. VIN decoding is a separate, much larger
  capability requiring a licensed data source.
