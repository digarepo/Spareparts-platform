# Reference data acquisition strategy — vehicles and categories (review document)

**Status:** proposal for review. No production data inserts without separate
explicit approval. Nothing here uses development seeds, demo data, or invented
compatibility information.

## 1. Principles

- Reference data is **curated, reviewed, real-world data** provisioned through
  the privileged ops channel, never application seeds.
- Every provisioned batch carries a recorded source and review decision so the
  audit trail can answer "where did this definition come from".
- Wrong reference data is worse than no reference data: absence produces
  honest empty states, errors produce false fitment and wrong classification.
- Acquisition is incremental. Coverage grows with merchant demand rather than
  speculative bulk imports.

## 2. Minimal proposed automotive category hierarchy

Proposed roots with first-level children. This is a starting taxonomy for
review, not exhaustive coverage; depth is deliberately capped at two levels
until classification usage proves the need for more.

```
Engine
  Engine gaskets and seals
  Pistons, rings and bearings
  Timing components (belts, chains, tensioners)
  Oil and fuel pumps
  Engine mounts
Fuel and air intake
  Fuel filters and injectors
  Air filters and intake components
  Throttle bodies and carburetors
Ignition and electrical
  Spark plugs and ignition coils
  Alternators and starters
  Batteries and cables
  Sensors and switches
  Lighting and bulbs
Cooling
  Radiators and hoses
  Water pumps and thermostats
  Fans and fan clutches
Transmission and drivetrain
  Clutch kits and components
  Gearbox components
  CV joints, axles and driveshafts
  Differential components
Suspension and steering
  Shock absorbers and struts
  Control arms, bushings and ball joints
  Steering racks, pumps and tie rods
Braking
  Brake pads and shoes
  Brake discs and drums
  Brake hydraulics (calipers, cylinders, lines)
Wheels, tyres and hubs
  Wheel bearings and hubs
  Tyres and tubes
Body and exterior
  Bumpers, panels and trim
  Mirrors, glass and wipers
  Doors, locks and hinges
Interior
  Seats, belts and interior trim
  Dashboard and instruments
Filters and service parts
  Oil, air, fuel and cabin filters
  Belts and hoses
```

Notes:

- "Filters and service parts" overlaps intentionally with engine-adjacent
  categories because buyers shop service kits by maintenance task; overlap is
  acceptable because classification is many-to-many.
- No category invents vehicle compatibility; classification is orthogonal to
  fitment.

## 3. Vehicle reference acquisition for Ethiopia

### 3.1 Fleet reality

The Ethiopian fleet is dominated by used imports, overwhelmingly Toyota
(Corolla, Yaris/Vitz, Hilux, Land Cruiser, Hiace/Dolphin), with meaningful
presence of Nissan, Honda, Hyundai/Kia, Suzuki, Mitsubishi, Isuzu trucks,
and Chinese light trucks. Exact share data should be confirmed against
customs/import statistics before prioritization.

### 3.2 Acquisition channels in order of preference

1. **Authoritative published references.** Manufacturer generation/year-span
   data from published manufacturer documentation and widely corroborated
   reference literature. Each definition batch is drafted as a reviewed ops
   SQL artifact with its sources noted in the governance reason.
2. **Merchant-driven demand.** The vehicle request channel (planned follow-up
   work) turns merchant frustration into a governed queue: merchants name the
   vehicle they need, operators research and create definitions with sources.
   This aligns coverage with actual commercial demand instead of speculation.
3. **Buyer-driven demand.** Storefront "vehicle not found" searches (once
   observability exists) provide a second demand signal.

### 3.3 Explicitly rejected channels

- Scraped or bulk-imported compatibility databases (fitment edges are
  merchant-asserted under Domain AO; imported fitment would fabricate
  accountability).
- Copying development or demo seed content.
- Crowdsourced spelling-variant cleanup without governance (the duplicate
  prevention tuple plus refinement flow already handles this).

### 3.4 Operational shape

- Definitions are provisioned in small reviewed batches (10 to 30 vehicles)
  through `ops/` SQL artifacts applied with the privileged provisioning
  principal, exactly like reference-status provisioning today.
- Alternatively, once the platform-admin vehicle UI is live, operators create
  definitions interactively with governance reasons; bulk artifacts remain the
  path for initial fleet coverage.
- Every batch approval decision is recorded in the operations log with its
  source list.

## 4. Category provisioning path

The category tree is small enough to govern interactively through the new
platform-admin categories surface once deployed. A reviewed ops SQL artifact
remains the fallback for fresh-install bootstrap so a clean deployment can
establish the reviewed baseline hierarchy without UI dependency. Both paths
emit the same governance audit trail.
