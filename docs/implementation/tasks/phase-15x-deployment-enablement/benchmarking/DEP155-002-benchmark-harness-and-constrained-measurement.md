# Task: DEP155-002 — Benchmark harness and constrained measurement

## Purpose

Reproducible k6-based measurement of production builds under resource
constraints representative of 4 GB and 8 GB VPS plans.

## Acceptance Criteria

- Measures p95/p99 latency, throughput, errors, per-container memory, DB connections.
- Compares postgres vs elasticsearch search providers under identical data.
- Includes correctness gates (no cross-tenant leakage, stock consistency).
