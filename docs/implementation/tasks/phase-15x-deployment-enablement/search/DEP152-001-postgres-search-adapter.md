# Task: DEP152-001 — PostgreSQL search adapter

## Purpose

Implement a PostgreSQL-backed adapter satisfying the existing search contract:
visibility rules, tenant isolation, pagination, normalized part-number matching,
vehicle fitment filtering, governed relevance config.

## Acceptance Criteria

- Same SearchExecutionRequest/SearchResultEnvelope contract as the ES adapter.
- pg_trgm/FTS indexes only where justified by measured need.
- Intentional provider differences documented.
