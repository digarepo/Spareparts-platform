# syntax=docker/dockerfile:1
# Production SSR image for @spareparts/storefront. Build from the REPOSITORY ROOT:
#   docker build -f apps/storefront/Dockerfile -t spareparts-storefront .

FROM node:22-slim AS deps
WORKDIR /app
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
RUN npx nx run @spareparts/storefront:build --skip-nx-cache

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
RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && rm -rf /var/lib/apt/lists/*
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
RUN groupadd -r spareparts && useradd -r -g spareparts spareparts
COPY --from=prod-deps --chown=spareparts:spareparts /app/node_modules ./node_modules
COPY --from=build --chown=spareparts:spareparts /app/packages ./packages
COPY --from=build --chown=spareparts:spareparts /app/apps/storefront/build ./apps/storefront/build
COPY --from=build --chown=spareparts:spareparts /app/apps/storefront/package.json ./apps/storefront/package.json
COPY --chown=spareparts:spareparts package.json ./package.json
USER spareparts
# react-router-serve honors PORT and otherwise defaults to 3000. The image
# contract (EXPOSE, healthcheck, reverse-proxy upstream) is 3001 — pin it
# here so the image is self-consistent regardless of orchestrator env.
ENV PORT=3001
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
# The server build exports a RELATIVE assetsBuildDirectory ("build/client"),
# and react-router-serve resolves it — plus the "public" static mount —
# against the process working directory. Running from the monorepo root /app
# silently falls through to SSR for every asset request (404 HTML bodies,
# unstyled pages, dead hydration). The application directory must be the
# runtime cwd.
WORKDIR /app/apps/storefront
CMD ["node", "../../node_modules/@react-router/serve/bin.js", "build/server/index.js"]
