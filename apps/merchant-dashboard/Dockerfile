# syntax=docker/dockerfile:1
# Static asset build for the merchant dashboard SPA (ssr:false — no Node server).
# Produces static files consumed by the reverse proxy / static file server.
# Build from the REPOSITORY ROOT:
#   docker build -f apps/merchant-dashboard/Dockerfile -t spareparts-merchant-dashboard .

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
RUN npx nx run @spareparts/merchant-dashboard:build --skip-nx-cache

# Static-only runtime: nginx serves the built SPA. No application server.
FROM nginx:1.28-alpine-slim AS runtime
RUN apk upgrade --no-cache \
  && apk add --no-cache --upgrade nginx busybox \
  && rm -f /etc/nginx/conf.d/default.conf \
  && mkdir -p /run/nginx
COPY --from=build /app/apps/merchant-dashboard/build/client /usr/share/nginx/html
COPY apps/merchant-dashboard/nginx.conf /etc/nginx/http.d/default.conf
RUN nginx -t
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
