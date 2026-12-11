# Task: DEP153-001 — Lean and full compose profiles

## Purpose

Docker Compose configurations for lean (no ES) and full (ES enabled) profiles
with private networking, resource limits, health checks, persistent volumes.

## Acceptance Criteria

- Lean starts and operates without Elasticsearch.
- Full starts and operates with Elasticsearch via profile selection.
- Disabled services produce no startup failures or retry loops.
