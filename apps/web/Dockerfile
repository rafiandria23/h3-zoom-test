# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# Next.js web app. Built from the workspace root:
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_URL=http://127.0.0.1:3000 -t h3-zoom-test-web .
#
# NEXT_PUBLIC_API_URL is inlined by Next at build time, so it must be the
# browser-facing API origin — not an internal compose hostname.

# ---- base: pinned package manager, shared by the build stages --------------
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# Node >= 25 no longer bundles Corepack: pin it exactly, as the CI setup action
# does. Yarn itself is resolved from package.json#packageManager on first use
# (nx prune copies that field into the pruned manifest for prod-deps).
RUN npm install --global --ignore-scripts --no-audit --no-fund --no-update-notifier corepack@0.36.0 \
 && corepack enable
WORKDIR /app

# ---- deps: workspace install, cached until a manifest or the lockfile moves -
FROM base AS deps
COPY --parents package.json yarn.lock .yarnrc.yml apps/*/package.json libs/*/package.json ./
RUN --mount=type=cache,target=/root/.yarn/berry/cache,sharing=locked \
    yarn install --immutable

# ---- build: Next production build (standalone output) ---------------------
FROM deps AS build
ENV NX_DAEMON=false \
    NX_NO_CLOUD=true \
    CI=true
ARG NEXT_PUBLIC_API_URL=http://127.0.0.1:3000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY . .
RUN --mount=type=cache,target=/app/.nx/cache,sharing=locked \
    yarn nx build @rafiandria23/h3-zoom-test-web

# ---- runtime: the standalone server + its assets, nothing else -----------
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    HOSTNAME=0.0.0.0
# `output: 'standalone'` (apps/web/next.config.js) emits a self-contained server
# with a minimal node_modules; static assets and public/ are copied separately.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 4000
CMD ["node", "apps/web/server.js"]
