# Task: DEP152-003 — Contract parity and correctness tests

## Purpose

Shared contract test suite executed against both adapters, plus tenant
isolation regression coverage on the pg adapter.

## Acceptance Criteria

- Parity tests pass for structured filters, pagination, visibility.
- Documented intentional differences excluded from parity by explicit list.
