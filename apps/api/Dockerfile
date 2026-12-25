# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f apps/api/Dockerfile -t sales-manager-api .
# Base image: Node 24 LTS on Alpine, tag for people and digest for reproducibility.
# Dependabot (.github/dependabot.yml) updates it. The mirror avoids Docker Hub rate
# limits; override it if needed: --build-arg NODE_IMAGE=node:24-alpine
ARG NODE_IMAGE=mirror.gcr.io/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

# ---- build: install the workspace slice the API needs and compile ----
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
# Without pnpm_config_verify_deps_before_run=false, `pnpm run` notices the workspace packages
# this image does not install and starts a second, full install.
ENV HUSKY=0 \
    CI=true \
    pnpm_config_verify_deps_before_run=false
RUN corepack enable

# Manifests first so the dependency layer is cached across source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/eslint-config/package.json packages/eslint-config/
RUN pnpm install --frozen-lockfile --filter "api..."

COPY packages/ packages/
COPY apps/api/ apps/api/
# The OpenAPI generator is a dev tool: keep it out of the runtime image.
RUN pnpm --filter api build && rm -rf apps/api/dist/scripts

# ---- prod-deps: production dependencies, exactly the versions of the lockfile ----
# Not `pnpm deploy --legacy`: it ignores the lockfile, so the image would run versions nobody tested.
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /repo
ENV HUSKY=0 \
    CI=true
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY infra/docker/prune-unreachable.mjs /tmp/
# `--ignore-scripts`: the root `prepare` runs husky, a dev dependency. One RUN, so that the
# packages removed never reach a layer.
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter-prod "api..." \
 && node /tmp/prune-unreachable.mjs /repo apps/api

# ---- runtime: production deps + compiled output only, non-root ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app/apps/api
COPY --from=prod-deps --chown=node:node /repo/node_modules /app/node_modules
COPY --from=prod-deps --chown=node:node /repo/packages /app/packages
COPY --from=prod-deps --chown=node:node /repo/apps/api ./
COPY --from=build --chown=node:node /repo/packages/contracts/dist /app/packages/contracts/dist
COPY --from=build --chown=node:node /repo/packages/domain/dist /app/packages/domain/dist
COPY --from=build --chown=node:node /repo/apps/api/dist ./dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
