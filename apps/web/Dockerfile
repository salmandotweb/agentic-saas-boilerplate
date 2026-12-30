# syntax=docker/dockerfile:1.7
#
# Build from the repository root, with the two origins the browser bundle
# inlines (the build fails without them):
#   docker build -f apps/web/Dockerfile -t acme-web \
#     --build-arg NEXT_PUBLIC_SITE_URL=https://app.example.com \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.example.com .
#
# The base image is pinned to one Node 24 release (`.nvmrc` names the major),
# and turbo to the lockfile's, so a rebuild of a commit builds the same image;
# Dependabot proposes the bumps.
FROM node:24.24.0-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /app

# Reduce the monorepo to what `web` needs, so a change in apps/api does not
# invalidate this image's install layer. The docs' API reference renders
# `apps/api/openapi.json` (the contract `openapi:check` keeps current), and
# web does not depend on the api package, so the prune would leave it out.
# The prune runs before anything is installed, so turbo is installed here on
# its own, at the version `pnpm-lock.yaml` resolves: the one
# `pnpm turbo build` runs below.
FROM base AS pruner
COPY pnpm-lock.yaml ./
RUN version="$(sed -n 's/^  turbo@\([0-9][^:]*\):.*/\1/p' pnpm-lock.yaml | head -n 1)" \
 && if [ -z "$version" ]; then echo "pnpm-lock.yaml names no turbo version" >&2; exit 1; fi \
 && npm install -g "turbo@$version"
COPY . .
RUN turbo prune web --docker \
 && mkdir -p out/full/apps/api \
 && cp apps/api/openapi.json out/full/apps/api/openapi.json

FROM base AS builder
COPY --from=pruner /app/out/json/ .
# The pnpm store lives in a build cache, not a layer: a lockfile change
# downloads only what changed.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=pruner /app/out/full/ .
# NEXT_PUBLIC_* values are inlined into the client bundle at build time, so
# they are build arguments, not runtime environment variables. Neither has a
# default: an image built without them would start, and pass its health
# check, with a localhost origin in every page it serves.
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SITE_URL
# Optional: the API's private origin, which turns the same-origin `/api/v1`
# proxy on. The rewrite is recorded during the build, so pass it here and set
# it again at runtime (`apps/web/.env.example`).
ARG API_INTERNAL_URL
RUN if [ -z "$NEXT_PUBLIC_API_URL" ] || [ -z "$NEXT_PUBLIC_SITE_URL" ]; then \
      echo "apps/web/Dockerfile needs two build arguments and has no default for either:" >&2; \
      echo "  --build-arg NEXT_PUBLIC_SITE_URL=<the public origin of this web app>" >&2; \
      echo "  --build-arg NEXT_PUBLIC_API_URL=<the origin browsers reach the API at>" >&2; \
      echo "Both are inlined into the browser bundle (apps/web/.env.example)." >&2; \
      exit 1; \
    fi
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    API_INTERNAL_URL=$API_INTERNAL_URL \
    NEXT_TELEMETRY_DISABLED=1
RUN pnpm turbo build --filter=web...

FROM node:24.24.0-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1
USER node
COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public
EXPOSE 3000
# The home page, as the hosts' own checks ask for it (`.railway/railway.ts`).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/" || exit 1
CMD ["node", "apps/web/server.js"]
