# syntax=docker/dockerfile:1
# Production image for @spareparts/api. Build from the REPOSITORY ROOT:
#   docker build -f apps/api/Dockerfile -t spareparts-api .
# Multi-stage: workspace-aware install, nx build, pruned runtime.

FROM node:22-slim AS deps
WORKDIR /app
# Workspace manifests first for layer caching. npm ci requires every
# workspace package.json present to resolve the lockfile.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/storefront/package.json apps/storefront/package.json
COPY apps/merchant-dashboard/package.json apps/merchant-dashboard/package.json
COPY apps/platform-admin/package.json apps/platform-admin/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/infra/search/package.json packages/infra/search/package.json
# node:22-slim (glibc): argon2 and other native modules resolve upstream
# prebuilds, so no compile toolchain is required at all.
RUN npm ci --ignore-scripts && npm cache clean --force

FROM deps AS build
COPY tsconfig.base.json nx.json ./
COPY tooling ./tooling
COPY packages ./packages
COPY domains ./domains
# Full apps tree: the nx build graph has cross-application dependencies
# (e.g. the API build chain includes the storefront build through shared
# packages), so copying only one app breaks the build. Runtime stages copy
# out only the artifacts they need — this stage is discarded.
COPY apps ./apps
RUN npx nx run @spareparts/api:build --skip-nx-cache

# Production dependency tree: re-install without devDependencies.
FROM node:22-slim AS prod-deps
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/storefront/package.json apps/storefront/package.json
COPY apps/merchant-dashboard/package.json apps/merchant-dashboard/package.json
COPY apps/platform-admin/package.json apps/platform-admin/package.json
COPY packages ./packages
RUN npm prune --omit=dev

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# openssl: prisma engines link against system OpenSSL and the CLI detects
# the version at runtime. Without the package, detection fails and prisma
# falls back to the openssl-1.1.x engine assumption — which happens to run
# on some architectures and crashes on others. This is a correctness
# requirement on the slim base, not a convenience (prisma documentation
# prescribes exactly this for debian-slim images). postgresql-client gives
# the provisioning runner psql as a verified alternative to prisma's
# opaque "Script executed successfully" execution reporting.
RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends openssl postgresql-client \
  && rm -rf /var/lib/apt/lists/*
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
# Stable runtime identity contract (DEP154): uid/gid are pinned to 999 so
# host-visible artifacts — above all the mediadata volume ownership — are
# reproducible across rebuilds. Deployment repair tooling and the runbook
# reference this contract; never let it drift.
RUN groupadd -r -g 999 spareparts && useradd -r -u 999 -g spareparts spareparts
# Media storage root for the filesystem adapter (MEDIA_STORAGE_ROOT). The
# directory must exist in the image with runtime-user ownership: docker
# initializes fresh named volumes from the image mountpoint, so without
# this the volume is root-owned and the non-root runtime cannot write.
# Restrictive by design — owner-only access (0700), never world-writable.
RUN mkdir -p /var/lib/spareparts/media && chown spareparts:spareparts /var/lib/spareparts/media && chmod 700 /var/lib/spareparts/media
# Runtime tree: production node_modules, workspace package dists, API bundle.
COPY --from=prod-deps --chown=spareparts:spareparts /app/node_modules ./node_modules
# Generated Prisma client is produced by db:generate during the build stage
# and is not part of the installed packages — copy it explicitly.
COPY --from=build --chown=spareparts:spareparts /app/node_modules/.prisma ./node_modules/.prisma
# Workspace packages ship their BUILT dist output — the API bundle requires
# them as externals at runtime.
COPY --from=build --chown=spareparts:spareparts /app/packages ./packages
COPY --from=build --chown=spareparts:spareparts /app/apps/api/dist ./apps/api/dist
COPY --chown=spareparts:spareparts apps/api/package.json ./apps/api/package.json
COPY --chown=spareparts:spareparts package.json ./package.json
USER spareparts
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
