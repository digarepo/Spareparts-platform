# Search provider operations (DEP152)

The platform supports two product search providers selected by deployment
configuration. Provider selection is infrastructure configuration, never a
behavioral fork: the request/response contract, visibility rules, tenant
isolation, pagination shape and deterministic tie-breaking are identical
across providers.

## Configuration

```env
SEARCH_PROVIDER=postgres        # default; no Elasticsearch required
# or
SEARCH_PROVIDER=elasticsearch   # requires a reachable cluster
```

Unknown values fail startup loudly. When `postgres` is selected the
Elasticsearch client is never constructed: a missing, unreachable or
misconfigured cluster cannot cause startup failure, retry loops or
misleading health status.

## Provider comparison

| Property                 | PostgreSQL (default)                                                                             | Elasticsearch                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Data source              | System of record, read live inside the caller's RLS transaction                                  | Denormalized projection index, synced through the projection queue |
| Freshness                | Zero lag; committed writes are immediately searchable                                            | Eventual; bounded by projection sync interval                      |
| Relevance scoring        | Weighted field-match summation (name 4, sku 3, category 2, description 1, attributes 1)          | BM25/tf-idf with analyzer chain, phrase boosting                   |
| Text matching            | `ILIKE` containment plus exact normalized part-number matching                                   | Tokenized analysis, stemming-like normalization                    |
| Fuzziness/typo tolerance | None (documented difference)                                                                     | Analyzer-dependent                                                 |
| Synonym expansion        | Application-side phrase expansion, same input as ES                                              | Same application-side expansion                                    |
| Fitment filtering        | Exact relational semantics of `expandEdgeYearKeys`/`isFullSpanExclusion`, computed at query time | Pre-expanded fit keys materialized at index time                   |
| Index lifecycle          | Honest no-ops; the database IS the index                                                         | Physical index build, alias swap, deletion                         |
| Reindex operation        | Completes immediately; nothing to rebuild                                                        | Full projection rebuild into a new physical index                  |
| Operational cost         | Zero additional infrastructure                                                                   | ~1 GB RAM idle, plus index management                              |

### Intentional documented differences

1. **Relevance ordering differs under `sort=relevance`.** Both providers
   return deterministic results with `product_id` tie-breaking, but the
   relative ordering of text-matched products differs because the scoring
   models differ. This is acceptable because relevance governance
   (Domain V) treats ranking as tunable, non-authoritative behavior.
2. **Typo tolerance.** PostgreSQL containment matching does not tolerate
   misspellings. If measured customer behavior shows meaningful typo-driven
   zero-result rates, that is an activation trigger for Elasticsearch (or a
   `pg_trgm` similarity enhancement, evaluated separately with evidence).
3. **Prefix/wildcard matching.** Elasticsearch analyzes edge n-grams or
   tokenizer behavior depending on mapping; PostgreSQL containment matching
   naturally covers substring and prefix queries.
4. **Reindex audit trail.** Under PostgreSQL, governed reindex operations
   complete instantly and their audit records reflect a verification pass
   rather than a physical rebuild. This is honest: there is nothing to
   rebuild because reads are live.

## Tenant isolation

Double-enforced identically in both providers:

1. Query-level visibility filters mirror `visibilityFiltersForContext`:
   customer scope restricts to `published`, tenant scope pins `tenant_id`,
   platform scope observes across tenants.
2. PostgreSQL RLS policies fail closed at the database. The adapter runs
   inside `AuthContextManager.withRlsTransaction`, so the session variables
   (`app.actor_kind`, `app.tenant_id`, `app.account_id`,
   `app.current_customer_id`) are always established before any query.

Raw SQL does not pass through Prisma model-operation interception, which is
why the adapter NEVER executes outside the explicit RLS transaction
boundary. The only exception is `ping()`, which runs `SELECT 1` against no
table and is used by health checks outside caller context.

## Elasticsearch activation procedure

Activation is a deployment change, not a migration project:

1. Provision the Elasticsearch service (compose `full` profile or external
   cluster) and verify cluster health independently.
2. Set `SEARCH_PROVIDER=elasticsearch` plus `ELASTICSEARCH_URL` (or
   `ELASTIC_HOST`/`ELASTIC_PORT`) in the API environment.
3. Restart the API. Startup validates the configuration but does not
   require cluster reachability.
4. Run a governed full reindex from `/admin/search` to build the physical
   index. Until the first reindex completes and the alias swaps, search
   results are empty under Elasticsearch — plan the activation window
   accordingly. Never activate in production without an immediately
   following reindex.
5. Verify `/admin/search/index-status` shows the expected document count
   matching the indexable product total.
6. Smoke-test representative searches: text, category filter, fitment with
   and without year, normalized part number, pagination.

### Rollback

Set `SEARCH_PROVIDER=postgres` and restart the API. PostgreSQL reads are
live against the system of record, so rollback is instant and lossless —
no index rebuild or data repair is required. The Elasticsearch cluster may
then be stopped or retained idle for re-evaluation.

### Measured activation triggers

Do not activate Elasticsearch based on catalog size alone. Activate when
one or more measured conditions hold:

- PostgreSQL search p95 latency exceeds 300 ms at production-representative
  concurrency after indexing and query review.
- Zero-result searches attributable to typos or tokenization exceed an
  agreed threshold of total search volume.
- Relevance quality complaints are traced to scoring-model limitations
  rather than data quality.
- Search CPU load on the database measurably contends with transactional
  workloads under peak traffic.

## Projection sync under PostgreSQL

The projection queue continues to drain through the same sync pipeline.
Because the adapter's indexing methods are no-ops, queue entries complete
immediately. This is intentional: no special casing exists anywhere in the
system, and switching providers never requires queue surgery. The queue
also remains correct if Elasticsearch is activated later — entries written
while PostgreSQL was active are long since drained, so activation relies on
the governed full reindex (step 4), not queue replay.
