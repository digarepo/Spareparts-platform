# Search reindex playbook

Search indexes are derived, disposable projections. PostgreSQL remains authoritative. A reindex must never be required for order, payment, inventory, fulfillment, identity, or authorization correctness.

## Index model

- Logical product alias: `spareparts-products` unless overridden by `ELASTICSEARCH_PRODUCT_ALIAS`.
- Physical index: `<alias>-v<version>`.
- Authoritative index metadata: `search_index_metadata` in PostgreSQL.
- Mapping hash: SHA-256 of the deterministic mapping/analyzer definition.
- Isolation strategy: shared index with mandatory visibility filters.
  - customer: `status=published`
  - tenant: exact `tenant_id`
  - platform: observational read-only cross-tenant visibility
- Aggregations/facets are intentionally not exposed by the MVP search API because they can create tenant-existence side channels.

## Preconditions

1. The operator has platform scope.
2. The intended mapping/config change is recorded in the search change log.
3. PostgreSQL migrations and search RLS policies have been applied.
4. Elasticsearch configuration passes startup validation.
5. `SEARCH_PROVIDER=elasticsearch` is active. Under the PostgreSQL provider
   the reindex endpoint rejects with a conflict because the database is read
   directly and there is no physical index lifecycle. When transitioning
   from PostgreSQL, the provider flip MUST deploy before the first reindex:
   from that moment catalog writes enqueue projection events again, so
   writes concurrent with the rebuild are captured in the queue, survive
   reindex completion, and are reprojected by the next sync pass. Queue
   replay can never substitute for this reindex because writes made while
   PostgreSQL was active were never enqueued.
6. No other product reindex is in `building` state:

   ```sql
   SELECT id, version, created_at
   FROM search_index_metadata
   WHERE index_name = 'spareparts-products'
     AND rebuild_state = 'building';
   ```

## Controlled rebuild

Use the platform-governed endpoint:

```http
POST /admin/search/reindex
Content-Type: application/json
Authorization: Bearer <platform-token>

{
  "entityType": "product",
  "reason": "approved search rebuild for mapping or recovery reason"
}
```

The service performs this sequence:

1. creates `search_index_metadata` in `building` state;
2. scans only approved catalog projection fields through the internal system projection boundary;
3. creates a new physical versioned index using deterministic mappings/analyzers;
4. bulk-upserts documents by stable product id, making retries safe;
5. verifies indexed document count equals source projection count;
6. swaps the logical alias to the new physical index;
7. marks the metadata `ready` and active;
8. writes immutable search audit entries.

Older physical indexes are retained for rollback until an operator explicitly removes them after verification.

## Verification

Run these checks before deleting old indexes:

1. `GET /admin/search/index-status` reports exactly one active logical product index version.
2. The physical index document count matches the response `indexedDocuments` count.
3. Anonymous customer search returns only `published` products.
4. Tenant search for tenant A returns no product whose `tenant_id` differs from tenant A.
5. Platform search remains observational and does not expose operational mutation capability.
6. Search responses include `authoritative: false` and `consistency: 'eventual'`.
7. Catalog, checkout, payment, inventory, and fulfillment endpoints remain operational when Elasticsearch is stopped.

## Rollback

If the new index is incorrect:

1. Do not mutate source catalog data to compensate for search.
2. Identify the prior ready physical index from `search_index_metadata` and Elasticsearch.
3. Repoint the alias manually to the prior physical index:

   ```json
   POST /_aliases
   {
     "actions": [
       { "remove": { "index": "spareparts-products-v*", "alias": "spareparts-products" } },
       { "add": { "index": "spareparts-products-v<prior-version>", "alias": "spareparts-products" } }
     ]
   }
   ```

4. Record the rollback in the search change log and insert a platform-audited corrective metadata/version entry through a subsequent governed rebuild.
5. Investigate the failed projection before retrying. Do not delete the failed index until evidence is captured.

## Safety rules

- Never index payments, escrow, credentials, authorization policy, raw inventory quantities, locks, error traces, or internal system state.
- Never use search output as authority for price, stock, order eligibility, payment state, fulfillment state, or visibility enforcement.
- If tenant context is missing or ambiguous, search must fail closed.
- If safe visibility cannot be enforced, return no partial results.
- Reindex failure may degrade discovery only; it must not block core commerce operations.
