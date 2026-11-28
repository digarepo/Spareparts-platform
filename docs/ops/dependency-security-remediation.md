# Dependency Security Remediation

Status: active maintenance control; current `dev` dependency audit is clean as of the Phase 9
post-completion remediation.

## Current remediation

`npm audit` reported ten moderate advisories in the development-only Nx toolchain dependency
closure. The direct cause was nested `minimatch@10.2.5` copies required exactly by `nx`,
`@nx/devkit`, and `@nx/react`.

The repository now uses the existing safe top-level `minimatch@11.0.5` through targeted npm
overrides on the three consumers that exact-pin vulnerable copies:

- `nx`;
- `@nx/devkit`;
- `@nx/react`.

This is deliberately narrower than a global minimatch override. It affects only those vulnerable
consumers and does not rewrite unrelated consumers. The lockfile now resolves all Nx minimatch
consumers to the hoisted patched `11.0.5` copy. Version-specific lockfile pruning without these
nested consumer overrides is not sufficient because `npm ci` must be able to reproduce the override
cleanly.

## Verification requirements

Dependency-security changes must verify all of the following before merge:

- `npm audit` reports zero vulnerabilities of every severity;
- `npm ls minimatch --all` contains no vulnerable `10.2.5` installation;
- `npx nx show projects` succeeds;
- uncached workspace typecheck, tests, and builds pass;
- root ESLint, lint-tool regression tests, Prettier, environment parity, and diff checks pass.

## Operational notes

- These vulnerable packages were development/build tooling dependencies, not production runtime
  payment, inventory, order, search, or fulfillment dependencies.
- Overrides are security controls and must not be broadened casually. Remove this targeted override
  only after Nx itself depends on a patched minimatch version and a clean audit remains reproducible.
- GitHub Dependabot alert counts are evaluated from the repository default branch. Remediating
  `dev` does not update alerts caused by a stale default branch until the default branch is updated.
- Zero current vulnerabilities is not a permanent guarantee. New advisories require recurring audit
  review before release/merge completion.
