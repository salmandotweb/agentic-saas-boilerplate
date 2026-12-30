# syntax=docker/dockerfile:1.7
#
# Build from the repository root:
#   docker build -f apps/api/Dockerfile -t acme-api .
#
# One image serves every process. The API runs the default command; the
# worker runs the same image with `node dist/worker.js`, and the pre-deploy
# step — the migrations, then the runtime role's password — with
# `node dist/database/predeploy.js`.
#
# The base image is pinned to one Node 24 release (`.nvmrc` names the major),
# and turbo to the lockfile's, so a rebuild of a commit builds the same image;
# Dependabot proposes the bumps.
FROM node:24.24.0-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /app

# Reduce the monorepo to what `api` needs, so a change in apps/web does not
# invalidate this image's install layer. The prune runs before anything is
# installed, so turbo is installed here on its own, at the version
# `pnpm-lock.yaml` resolves: the one `pnpm turbo build` runs below.
FROM base AS pruner
COPY pnpm-lock.yaml ./
RUN version="$(sed -n 's/^  turbo@\([0-9][^:]*\):.*/\1/p' pnpm-lock.yaml | head -n 1)" \
 && if [ -z "$version" ]; then echo "pnpm-lock.yaml names no turbo version" >&2; exit 1; fi \
 && npm install -g "turbo@$version"
COPY . .
RUN turbo prune api --docker

FROM base AS builder
COPY --from=pruner /app/out/json/ .
# The pnpm store lives in a build cache, not a layer: a lockfile change
# downloads only what changed.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=pruner /app/out/full/ .
RUN pnpm turbo build --filter=api...
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter=api deploy --prod --legacy --store-dir /pnpm/store /out/api

FROM node:24.24.0-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000
USER node
COPY --from=builder --chown=node:node /out/api ./
EXPOSE 4000
# In the image rather than in each host's configuration, because one check
# suits both long-running commands: the API and the worker each answer
# `GET /api/v1/health` on PORT, the worker on a listener that serves nothing
# else. The pre-deploy step listens on nothing and exits, so whatever runs it
# turns the check off (`deploy/compose/compose.yaml`).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/v1/health" || exit 1
CMD ["node", "dist/main.js"]
