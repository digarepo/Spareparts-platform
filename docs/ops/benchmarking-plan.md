# Benchmarking plan (DEP155)

Evidence-based measurement methodology for infrastructure qualification.
Distinguishes measured results from estimates. Benchmarks run against
production container builds, never dev servers.

## Environment classes

| Class                               | Purpose                              | Valid evidence                                                     |
| ----------------------------------- | ------------------------------------ | ------------------------------------------------------------------ |
| Desktop staging, SSD                | Functional + comparative measurement | Latency/throughput trends, provider comparison, memory floors      |
| Desktop staging, HDD                | Functional verification only         | NOT performance evidence (100x slower random I/O than cloud disks) |
| Constrained cgroup (simulated 4 GB) | VPS qualification proxy              | Memory ceilings, OOM behavior, degradation shape                   |
| Cloud VPS (future)                  | Production qualification             | The only authoritative latency/throughput evidence                 |

Load generation MUST run over LAN. The ~1-2 Mbps upload uplink saturates
long before the application does, so any measurement through the tunnel
or public path measures the uplink, not the platform.

## Data shapes

Synthetic catalogs via `tooling/seed-bench-catalog.mjs` at 10,000 and
50,000 products, each with one variant, one OEM part number, taxonomy
assignment and fitment edges for even-numbered products. 100k+ is
optional; qualify 10k/50k first because launch catalogs will not exceed
them.

## Measurement matrix

For each catalog size x each memory configuration (4 GB-simulated, 8 GB):

1. **Idle baseline**: `docker stats` after 5 minutes idle — per-container
   RSS, total memory, database connections.
2. **Search latency**: `bench-deploy.mjs --scenario search` at
   concurrency 5/10/25, 60 s each. Record p50/p95/p99, rps, error rate.
3. **Browse latency**: `--scenario browse`, same shape.
4. **Mixed workload**: `--scenario mixed` — 70/30 search/browse.
5. **Transactional contention**: mixed workload WHILE a checkout/order
   creation loop runs at low concurrency (2). Watch for lock contention
   and latency crossover between search and transactional paths.
6. **Resource snapshots**: `docker stats --no-stream` before/during/after
   each run, appended to bench-resources.jsonl.
7. **Provider comparison**: identical matrix with SEARCH_PROVIDER=postgres
   vs elasticsearch (full profile) at 50k. This is the Elasticsearch
   activation evidence base.

## Acceptance thresholds (provisional, revisable with evidence)

- Search p95 < 300 ms at concurrency 10, 50k catalog, postgres provider.
- Browse p95 < 200 ms at concurrency 10.
- Error rate < 0.1% under sustained load.
- No container OOM kills in the 4 GB-simulated configuration.
- Idle total memory footprint < 2.5 GB lean profile (leaves headroom
  for OS + database working set growth on a 4 GB VPS).

## RLS overhead measurement (read-only investigation)

Compare p95 of a representative catalog read with the RLS-context
transaction wrapping (production path) versus a direct query on the
migration connection. Quantifies the isolation cost WITHOUT changing the
architecture. Any modification requires separate approval.

## Upgrade triggers (measured, not size-based)

- Postgres search p95 sustained > 300 ms after query/index review →
  evaluate Elasticsearch activation.
- Database CPU sustained > 70% during mixed load → vertically scale DB
  first (cheapest), then evaluate read scaling.
- API memory sustained > 80% of container limit → raise limit or split
  deployment before adding instances.
- Redis memory near maxmemory → review key posture; never switch to
  eviction for correctness-critical keys.
