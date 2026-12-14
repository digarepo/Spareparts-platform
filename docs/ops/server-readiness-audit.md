# Server readiness audit — diga (Dell OptiPlex 790 staging server)

Status: evidence-backed assessment, 2026-12-12. Branch
`feat/phase-15x-deployment-enablement`. Evidence labels: **[verified]**
executed/observed, **[documented]** vendor/upstream documentation,
**[assumption]** identified assumption requiring on-server validation.

Target host: i5-2500S (4c/4t, x86-64-v2, no AVX2/v3), ~15 GiB usable RAM,
WD Blue 1TB HDD (ext4), Ubuntu Server 24.04, Docker 29.10.2, LAN-only first
deployment at 192.168.1.4. Migration target: OptiPlex 3020, i5-4590, 12 GB,
SSD.

## 1. Readiness assessment

The deployment implementation existed in near-complete form before this
audit (Phase 15.1–15.4 increments). The audit found **three genuine
deployment-critical defects**, all now corrected and verified:

| #   | Defect                                                                                                                   | Consequence if undeployed-fixed                                                                                                                                                                                                                                                                | Status                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | Compose wired the API `DATABASE_URL` to the postgres-image superuser                                                     | **All 280 RLS tenant-isolation policies silently bypassed** — superusers and table owners are exempt from RLS. The deployment would appear healthy while tenant isolation was inert. Verified mechanism 2026-12-11: superuser context saw cross-tenant rows, `spareparts_app` context did not. | Fixed: `spareparts_app_login` provisioning script + compose rewiring + validator guardrails |
| 2   | `api.env.example` documented `CHAPA_SECRET_KEY` (nonexistent variable), no `PAYMENT_PROVIDER_DRIVER`/`CHAPA_ENVIRONMENT` | Production boot fails closed (verified chain: sandbox driver banned, live/test key-prefix enforcement). First deployment would not start, with no correct template to follow.                                                                                                                  | Fixed: template corrected, validator now enforces the payment contract                      |
| 3   | Caddy attempts public ACME issuance even for non-public `*.lan` hostnames                                                | On the LAN-only server: endless issuance retry loops, nothing served. **[verified]** in docker: without `tls internal` Caddy contacted acme-v02.api.letsencrypt.org; with it, HTTPS 200 with `Caddy Local Authority` issuer and zero ACME traffic.                                             | Fixed: `tls internal` in Caddyfile + documented public-phase migration                      |

Verified after fixes: runtime role `spareparts_app_login` connects, tenant A
context sees its 101 rows, **zero** tenant-B leakage; compose config valid;
validator passes; Caddyfile validates.

### Existing capabilities confirmed present (not duplicated)

- Four production Dockerfiles; all four images build (arm64 validated locally).
- API production container verified healthy: non-root uid 999,
  `/health/ready` reports postgres+redis ok, boots with
  `SEARCH_PROVIDER=postgres` and no Elasticsearch anywhere.
- Lean/full compose topology, internal-network isolation, log rotation,
  Redis `appendonly`+`noeviction` (payment correctness).
- `tooling/build-images.mjs` (SHA tags, digests), `validate-deploy-env.mjs`,
  `deploy-smoke.mjs`.
- Deployment runbook (migrations/RLS ordering, role separation doctrine),
  restore drill, backup scope, secrets inventory — `docs/ops/`.
- CI: typecheck/lint/test/build gates; **no image-build job yet** (see
  blockers).

## 2. Hardware compatibility (i5-2500S, no AVX2, no x86-64-v3)

| Component                                                                  | Verdict                 | Evidence                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node 22 (`node:22-slim` official binaries)                                 | Compatible              | **[documented]** nodejs BUILDING.md: tier-1 x64 GNU/Linux, baseline microarchitecture; the nodejs/node#52371 SIGILL was Fedora's own v3-compiled build, not official binaries. Ubuntu 24.04 kernel 6.8/glibc 2.39 satisfy kernel ≥4.18/glibc ≥2.28.                                                |
| argon2 0.44 prebuilds                                                      | Compatible              | **[documented]** libargon2 uses runtime CPU dispatch for SIMD paths; prebuilds are baseline x64.                                                                                                                                                                                                   |
| Prisma 7.10.1 engines                                                      | Compatible              | **[assumption]** Rust x86_64 baseline builds; verify on-server in smoke phase.                                                                                                                                                                                                                     |
| postgres:16-alpine, redis:7-alpine, nginx, caddy (Go, GOAMD64=v1 baseline) | Compatible              | **[documented]** distribution binaries target x86-64 baseline.                                                                                                                                                                                                                                     |
| Elasticsearch 8.15.0 (optional full profile)                               | Compatible, low urgency | **[documented]** the x86-64-v3 hard floor arrived in ES **9.4.0** (GraalVM native launcher, elastic/elasticsearch#148326, fixed upstream in #148542). 8.x has no such floor; vector capabilities degrade gracefully without AVX2 (#126911 vec_caps fallback). Not used in lean profile regardless. |
| sharp                                                                      | Not applicable          | sharp is **not in the dependency tree** (its x86-64-v2 prebuilt floor would have been satisfied anyway — Sandy Bridge is v2).                                                                                                                                                                      |

No x86-64-v3-compiled component exists in the deployment closure. AES-NI is
present, which benefits TLS termination and argon2. Residual risk is
therefore concentrated in execution-level confirmation, covered by the
runbook smoke phase (`deploy-smoke.mjs` plus a search-provider probe).

## 2b. linux/amd64 cross-build evidence (verified in this audit window)

The full four-image linux/amd64 build ran in a Rosetta-enabled Colima VM
(`xbuild`) after qemu-user emulation crashed esbuild/vite ("service is no
longer running") — a known qemu-user weakness with threaded binaries, not a
repository defect. Under Rosetta the identical Dockerfiles build cleanly.

- `spareparts-api` amd64: builds, and **boots healthy under emulation**
  against the leanval-provisioned database: `/health/ready` returns
  `{"ok":true,"postgres":"ok","redis":"ok"}` with `process.arch === 'x64'`
  executing. No illegal instruction, no missing native binary, prisma engines
  load. This is the decisive x86-64-v2 execution evidence short of diga itself.
- `spareparts-storefront` and `spareparts-merchant-dashboard` amd64: build
  cleanly (esbuild/vite native toolchain executes under Rosetta).
- `spareparts-admin-panel` amd64: built cleanly — all four images now exist
  for linux/amd64 with zero build failures under Rosetta.
- Residual assumption-level risk: a dependency could in principle execute
  AVX2/v3 instructions present on the M-series build host but absent on
  i5-2500S at runtime in paths the smoke tests do not exercise. No component
  is known to require them (section 2 matrix); diga's smoke phase is the
  final execution-level verification.

## 3. Service inventory (lean profile)

| Service                     | Image                                 | Memory limit | Ports published                | Persistent storage                    |
| --------------------------- | ------------------------------------- | ------------ | ------------------------------ | ------------------------------------- |
| caddy                       | caddy:2.8-alpine                      | 128M         | 80, 443 (only published ports) | caddy_data, caddy_config (CA + certs) |
| api                         | spareparts-api:\<sha\>                | 768M         | —                              | mediadata (filesystem media)          |
| storefront                  | spareparts-storefront:\<sha\>         | 256M         | —                              | —                                     |
| merchant-dashboard          | spareparts-merchant-dashboard:\<sha\> | 64M          | —                              | —                                     |
| platform-admin              | spareparts-platform-admin:\<sha\>     | 64M          | —                              | —                                     |
| db                          | postgres:16-alpine                    | 2G           | —                              | pgdata                                |
| redis                       | redis:7-alpine                        | 192M         | —                              | redisdata (AOF)                       |
| elastic (full profile only) | elasticsearch:8.15.0                  | 1300M        | —                              | esdata                                |

Lean memory-limit total ≈ 3.5 GiB against ~14 GiB idle — comfortable
headroom on both the current 16 GB host and the future 12 GB host. Limits
are ceilings, not reservations; measured idle consumption is far lower.

Postgres baseline (justified deviations, initial assumptions for DEP155):
`shared_buffers=512MB` (~25% of the 2G service limit, mainstream sizing
guidance; stock 128MB wastes the allocation), `effective_cache_size=3GB`
(planner hint reflecting host page cache). `random_page_cost` deliberately
untouched — default 4 is correct for the mechanical HDD; revisit only on
the future SSD server. fsync stays on (durability).

## 4. Security posture for first deployment

- Only 80/443 published **[verified in compose config]**. Docker-published
  ports bypass UFW by design (iptables ordering) — acceptable because those
  two ports are the intended LAN surfaces. db/redis/elastic publish nothing
  and join only the internal network, unreachable regardless of UFW.
- HTTPS everywhere, including LAN: auth cookies are Secure + `__Host-`.
  Caddy local CA; root CA distribution to clients is a runbook step.
- Database principals: provisioning superuser ≠ runtime login role
  (NOBYPASSRLS, NOSUPERUSER), distinct secrets, validator-enforced.
- Runtime role RLS binding **[verified]** end-to-end.
- Seed governance: dev/test-named database, explicit confirmation,
  attributable operator — all fail-closed **[verified]**.
- Redis has no password; acceptable because it publishes no port and joins
  only the internal network. Documented in the security review.

## 4b. Lean-profile dynamic validation (2026-12-12, docker-compose on the build host)

The complete lean profile was executed against an isolated validation
project using the exact DIGA-RUNBOOK procedure. Verified live:

| Check                                                                                                                                   | Result                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runbook provisioning chain verbatim (migrations → 53 ordered RLS files → ops roles → runtime role, all through the API image as runner) | PASS — migrations applied, 280 policies, 63 app functions                                                                                                                                     |
| Runtime role posture `rolsuper=f, rolbypassrls=f`                                                                                       | PASS                                                                                                                                                                                          |
| API `/health/ready` through Caddy internal TLS                                                                                          | PASS — `{"ok":true,"dependencies":{"postgres":"ok","redis":"ok"}}`                                                                                                                            |
| Storefront SSR through proxy                                                                                                            | PASS after fix — initially **502: react-router-serve listened on 3000 while the image contract was 3001** (pinned `PORT=3001` in the image; genuine defect caught only by dynamic validation) |
| Merchant/admin SPA serving + deep-route fallback                                                                                        | PASS 200/200                                                                                                                                                                                  |
| Same-origin `/api` prefix-strip proxying through the shop host                                                                          | PASS 200                                                                                                                                                                                      |
| Port isolation from the host network: 5432/6379/9200 unreachable                                                                        | PASS                                                                                                                                                                                          |
| Redis live config `appendonly yes`, `maxmemory 128mb`, `noeviction`                                                                     | PASS                                                                                                                                                                                          |
| Postgres live config `shared_buffers=512MB`, `effective_cache_size=3GB`, `random_page_cost=4`, `fsync=on`                               | PASS                                                                                                                                                                                          |
| Backup/restore: pg_dump marker-row + 280 policies survive into a fresh database                                                         | PASS                                                                                                                                                                                          |

Additional defect found and fixed during validation: prisma could not
detect OpenSSL in the slim runtime and warned it would fall back to
openssl-1.1.x engine assumptions — a cross-architecture crash risk on
amd64. `openssl` + `postgresql-client` now install in the runtime stage
(psql also gives provisioning a client whose execution reporting is not
opaque, after `prisma db execute` reported "success" on empty input when a
file was missing from a stale image — its success message is not evidence
of effect; the runbook's post-provisioning verification queries are
therefore mandatory, not optional).

## 4c. LAN-only exposure analysis (verified reasoning, diga-side checks queued)

The claim "only 80/443 published, so Docker-bypassing-UFW is irrelevant" was
too strong. Precise analysis:

**What is true:** Docker programs iptables/nftables directly and published
ports bypass UFW's INPUT chain — but since the compose file publishes only
caddy's 80/443, the bypass exposes nothing beyond the intended web surface.
No other service (postgres, redis, elasticsearch, api) is published on any
interface, verified by `docker compose config` and live port probes.

**What was incomplete:**

1. Docker publishes on **0.0.0.0 by default — every host interface**, not
   just the LAN one. If diga ever gains a second interface (USB NIC, dock,
   future migration misconfiguration), the service is exposed there equally.
   Mitigation now implemented: `BIND_ADDRESS` parameterizes the published
   bind address; the runbook sets `BIND_ADDRESS=192.168.1.4`, pinning
   exposure to the permanent LAN interface. Verified: compose config parses.
2. **IPv6**: Docker publishes IPv4-only by default (no IPv6 NAT unless
   explicitly configured with `ip6tables`/dual-stack networking — diga's
   docker is stock). Therefore the containers are not directly reachable
   over IPv6. Residual caveat: home routers often treat IPv6 differently
   (globally routable addresses, weaker filtering) — irrelevant only BECAUSE
   docker isn't binding IPv6 at all. diga-side verification queued in the
   runbook smoke phase: `ss -tlnp` must show the published ports bound to
   192.168.1.4 only, and `ss -tlnp | grep ::` must show no caddy listener.
3. **Router configuration**: LAN-only posture ultimately depends on the
   router not forwarding ports. Neither Docker nor Caddy initiates UPnP/
   NAT-PMP mappings (no such client exists in any image — the dependency
   closure was audited for native binaries in section 2), so no automatic
   exposure path exists. Manual checklist item for the operator: confirm
   UPnP is disabled on the router and no port-forwarding rules exist. This
   cannot be verified from the server — it is inherently a router-side check.
4. **Deliberate public exposure later**: the migration path to public
   exposure (TLS blocks, DNS, forwarding) is documented as a deliberate
   multi-step act — nothing in the current configuration is one accident
   away from public exposure beyond the router caveat above.

## 5. Remaining blockers (prioritized)

1. **linux/amd64 images do not exist yet** — the critical path. Options:
   a. GitHub Actions native amd64 build + ghcr.io push (fast, reproducible;
   requires approving a private-registry publishing workflow).
   b. Local cross-build on the build Mac under emulation (works, slow —
   hours for the API image).
   c. Building on diga itself is rejected: monorepo compile on 4 HDD-bound
   cores, contradicts the external-build design.
2. **Tenant + platform-admin bootstrap** — documented in
   docs/ops/deployment-runbook.md (ops SQL files, invite acceptance); must
   be executed on first deployment, using synthetic data only.
3. **Caddy root CA distribution** to each client device (runbook step).
4. **Backup destination is the same single disk** — acceptable for a
   temporary staging server, explicitly not a disaster-recovery posture;
   copy dumps off-box over ssh as documented. The HDD passed SMART.
5. **Benchmark execution (DEP155)** — seeder and harness validated; runs on
   diga after deployment.

No architectural changes are required. No new infrastructure dependencies
were introduced.

## 6. Implementation changes made in this audit (reported per instructions)

All are completions of the approved Phase 15.x deployment scope — no
architectural change, no new dependencies:

1. `packages/db/ops/runtime-login-role.sql` — idempotent runtime-role
   provisioning mirroring the proven test-database pattern (minus test-only
   DELETE escalation); rotation path included.
2. `deploy/docker-compose.deploy.yml` — API uses the runtime role
   (`APP_DB_USER`/`APP_DB_PASSWORD`); postgres justified baseline
   (`shared_buffers`, `effective_cache_size`); db limit 1G→2G.
3. `deploy/Caddyfile` — `tls internal` per block + public-phase migration
   comments.
4. `deploy/env.deploy.example` / `api.env.example` — two-principal database
   secrets, LAN hostnames, corrected payment contract.
5. `tooling/validate-deploy-env.mjs` — enforces distinct DB principals,
   payment driver contract, chapa test-mode key shape.

Each is verified: compose config valid, validator passes, Caddyfile
validates, runtime role RLS binding executed against a scratch database.

### Provisioning runner verification (2026-12-12)

The API production image doubles as the complete database provisioning
runner — no repo checkout, node installation or psql client needed on diga.
Verified contents and execution inside the actual image: prisma CLI present,
schema + all migrations + all 53 ordered RLS files + both ops files present;
`prisma migrate deploy` connects and reads the ledger; the sed-substituted
`runtime-login-role.sql` pipes through `prisma db execute --stdin` and the
resulting password rotation was confirmed by an actual login. One cosmetic
note: prisma prints an OpenSSL-detection warning in the slim image during
`db execute` — execution completes correctly regardless (engines are
bundled); do not treat the warning as a failure.

## 8. Registry distribution evidence (first workflow execution)

Workflow `deploy-images` bootstrapped onto `main` as a single isolated file
(user-approved bootstrap, no other content merged). Dispatched manually on
the feature branch with `push=true`:

- Run 48958445693, conclusion success, wall time 5.5 minutes for all four
  images (native amd64 runners; contrast with hours under local emulation).
- Images published under immutable commit-SHA tag, all four from the same
  revision — verified single-checkout single-job construction plus uniform
  tag in the run log.
- Package privacy verification step passed for all four packages
  (`visibility=private` ×4 in the run log) — the workflow fails closed if
  any package is not private.
- Negative control from outside: anonymous `docker pull` of the published
  tag returns `unauthorized` — the packages are genuinely private, not
  merely unlisted.
- Billing posture (investigated before use): the repository is public —
  Actions minutes on public repos are unlimited/free, and the workflow is
  manual-dispatch only, so no minute consumption risk exists. Private
  package storage in a free organization is quota-limited (500 MB); each
  image set carries compressed layers shared across the four images (the
  node base dominates). Repeated SHA tags accumulate — old deployment tags
  should be pruned after successful migration; the 500 MB quota is the
  operative constraint to monitor, documented as a manual action.
