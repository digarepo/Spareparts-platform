# Environment parity and quality gates

Environment-specific configuration may change availability, endpoints, credentials, timeouts, and
operational ceilings. It must never change domain semantics.

## Rules

- Domain and contract packages must not read `process.env` or `import.meta.env` directly.
- Runtime configuration is loaded and validated at application boundaries before startup.
- Production validation may impose stronger security requirements, such as HTTPS callback URLs and
  minimum JWT secret lengths. Those are protective deployment requirements, not semantic drift.
- Provider sandbox availability is an availability/capability control; production rejects sandbox
  provider selection rather than altering payment semantics.
- Tests and development may use higher operational rate-limit ceilings. Exhaustion behavior remains
  identical: explicit HTTP 429 before mutation.

## Enforced checks

The repository now includes:

- `npm run check:env-parity` — blocks direct environment access and environment-specific semantic
  branching in `domains`, `packages/contracts`, and `packages/observability`.
- `.github/workflows/ci.yml` — runs environment parity, uncached typecheck, build, ESLint errors,
  lint-tool regression tests, and formatting checks.

The CI workflow is a repository gate definition. Branch protection must mark the `quality gates`
job as required when remote protection is configured; local Git cannot prove or mutate GitHub branch
protection without administrative action.

## Adding configuration

1. Define the variable in `.env.example` with a safe placeholder.
2. Validate it at startup in API or worker runtime configuration when startup correctness depends on it.
3. Pass values into domain/application services explicitly.
4. Document ownership and rotation if it is secret material.
5. Never branch domain behavior on `NODE_ENV`.
