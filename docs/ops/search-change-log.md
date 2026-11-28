# Search change log standard

Search behavior is governed. Silent changes to ranking, relevance, index scope, visibility semantics, mappings, synonyms, or freshness behavior are forbidden.

Use this format for every intentional change before rollout. Operational audit rows in `search_audit_log` are the system record; this document standard is the human approval and rollback record.

## Required entry

```text
Date:
Change identifier:
Approved by:
Implemented by:
Scope: global | tenant:<tenant-id> | index-lifecycle
Type: synonyms | weights | mapping | analyzer | index-boundary | visibility | freshness | rollback
Reason:
Expected impact:
Non-goals / forbidden effects:
Source-of-truth impact: none (required)
Tenant-isolation impact:
Rollback plan:
Verification evidence:
```

## Required review statements

Every entry must explicitly answer:

1. Does this change affect eligibility or only ordering/presentation?
2. Does it depend on pricing, inventory, conversion, payment outcome, tenant profitability, or platform revenue? The answer must be no.
3. Can a tenant influence global ranking? The answer must be no.
4. Can the change expose draft, unpublished, cross-tenant, payment, inventory, credential, or internal operational data? The answer must be no.
5. Is the ranking deterministic for the same query and visibility context?
6. Can the change be explained conceptually without provider-internal implementation details?
7. Can the index be discarded and rebuilt from PostgreSQL?

## Auditable changes

The following require both a search audit-log entry and a human change-log record:

- synonym creation or replacement;
- neutral field-weight changes;
- product mapping/analyzer changes;
- index lifecycle operations and rollback;
- changes to entity allowlists or visibility rules;
- changes to consistency/freshness expectations.

## Prohibited changes

The following are not valid search-configuration changes and must be rejected rather than logged as approved work:

- boosting tenants for commercial reasons;
- suppressing tenants or products outside explicit visibility rules;
- ranking by price, inventory availability, conversion, payment success, or platform revenue;
- hidden personalization that changes fairness or eligibility;
- indexing raw inventory quantities, payments, escrow state, credentials, authorization policy, locks, or error traces.
