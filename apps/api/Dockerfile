# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# NestJS + Fastify API. Built from the workspace root:
#   docker build -f apps/api/Dockerfile -t h3-zoom-test-api .
# The BullMQ worker (ItemsProcessor) runs in this same process — no separate
# worker image is needed.

# ---- base: pinned package manager, shared by the build stages --------------
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# Node >= 25 no longer bundles Corepack: pin it exactly, as the CI setup action
# does. Yarn itself is resolved from package.json#packageManager on first use.
RUN npm install --global --ignore-scripts --no-audit --no-fund --no-update-notifier corepack@0.36.0 \
 && corepack enable
WORKDIR /app

# ---- deps: workspace install, cached until a manifest or the lockfile moves -
FROM base AS deps
COPY --parents package.json yarn.lock .yarnrc.yml apps/*/package.json libs/*/package.json ./
RUN --mount=type=cache,target=/root/.yarn/berry/cache,sharing=locked \
    yarn install --immutable

# ---- build: bundle main.js, then prune the lockfile to prod deps -----------
# The prune target writes no packageManager field, without which Corepack
# would install prod-deps with Yarn 1: that can't read this Yarn 4 lockfile,
# re-resolves every range from the registry, and runs install scripts. Copy
# the workspace's pin into the pruned manifest.
FROM deps AS build
ENV NX_DAEMON=false \
    NX_NO_CLOUD=true \
    CI=true
COPY . .
# apps/api/prisma.config.ts reads DB_* at module load even for `generate`, so
# pass throwaways here — real values come from compose at runtime.
RUN --mount=type=cache,target=/app/.nx/cache,sharing=locked \
    DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=build DB_PASSWORD=build DB_NAME=build \
      yarn nx run @rafiandria23/h3-zoom-test-api:prisma -- generate \
 && yarn nx build @rafiandria23/h3-zoom-test-api \
 && yarn nx run @rafiandria23/h3-zoom-test-api:prune \
 && node -e "const f='apps/api/dist/package.json', p=require('./'+f); p.packageManager=require('./package.json').packageManager; require('fs').writeFileSync(f, JSON.stringify(p, null, 2)+'\\n')"

# ---- prod-deps: install only what the pruned lockfile lists ---------------
FROM base AS prod-deps
COPY --from=build /app/.yarnrc.yml /app/apps/api/dist/package.json /app/apps/api/dist/yarn.lock ./
# Yarn 4 with the workspace .yarnrc.yml (node-modules linker, no dependency
# install scripts). The pruned lockfile writes the app's own entry with bare
# ranges; update-lockfile only adds their `npm:` protocol (no resolution or
# checksum changes), then the install is held to the lockfile.
RUN --mount=type=cache,target=/root/.yarn/berry/cache,sharing=locked \
    yarn install --mode=update-lockfile \
 && yarn install --immutable

# ---- runtime: alpine + prod node_modules + the bundle, nothing else --------
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./
# MultipartInterceptor streams uploads to <cwd>/uploads — mount a volume here.
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 3000
CMD ["node", "main.js"]
