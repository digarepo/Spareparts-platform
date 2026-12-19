# Task: DEP152-002 — Provider selection + Elasticsearch optionality

## Purpose

SEARCH_PROVIDER=postgres|elasticsearch configuration-driven selection.
Elasticsearch absence must not cause startup failure, retry loops or misleading
health status when postgres is selected.

## Acceptance Criteria

- Default provider documented.
- ES client not instantiated when postgres selected.
- Activation/synchronization/rollback procedure documented.
