# Task: DEP151-001 — Production API image

## Purpose

Create the missing production Dockerfile for the NestJS API with reproducible
monorepo-aware builds.

## Acceptance Criteria

- Builds from repo-root context with pinned dependencies (npm ci).
- Multi-stage: build with dev deps, runtime with production deps only.
- Non-root runtime user.
- linux/amd64 target.
- Health check hitting /health/ready.
