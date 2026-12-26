# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f apps/web/Dockerfile -t sales-manager-web .
# Same base image as apps/api/Dockerfile: tag for people, digest for reproducibility.
# Dependabot (.github/dependabot.yml) updates both.
ARG NODE_IMAGE=mirror.gcr.io/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

# ---- build: install the workspace slice the web app needs and compile it ----
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
# Without pnpm_config_verify_deps_before_run=false, `pnpm run` notices the workspace packages
# this image does not install and starts a second, full install.
ENV HUSKY=0 \
    CI=true \
    pnpm_config_verify_deps_before_run=false \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/eslint-config/package.json packages/eslint-config/
RUN pnpm install --frozen-lockfile --filter "web..."

COPY packages/ packages/
RUN pnpm --filter "web^..." build
COPY apps/web/ apps/web/
# Next serializes next.config.ts into the server at build time, so the Server Actions allow-list
# is fixed here. Server Actions of the app's own host always work; pass the public origin when a
# proxy rewrites Host. It is not a secret. Every other setting is read at runtime.
ARG APP_ORIGINS=http://localhost:3000
RUN APP_ORIGINS=${APP_ORIGINS} API_URL=http://localhost:4000 pnpm --filter web build

# ---- runtime: traced files only, non-root, no package manager needed ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
