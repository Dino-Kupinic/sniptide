# Sniptide as a standalone Next.js server, for Coolify (or any Docker host).
# Build: docker build -t sniptide .   Run: see README ("Deploy").

# Node runs Next (as in development); Bun only installs packages and runs scripts. Next under
# Bun's own runtime crashes during the build.
FROM node:24-slim AS build
COPY --from=oven/bun:1.4.4 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Install from the manifests first so the dependency layer is cached between code changes.
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY apps/docs/package.json apps/docs/
COPY apps/extension/package.json apps/extension/
COPY apps/vscode/package.json apps/vscode/
COPY apps/admin/package.json apps/admin/
COPY packages/auth/package.json packages/auth/
COPY packages/cli/package.json packages/cli/
COPY packages/contracts/package.json packages/contracts/
COPY packages/mcp/package.json packages/mcp/
COPY packages/oauth-client/package.json packages/oauth-client/
COPY packages/sdk/package.json packages/sdk/
COPY packages/db/package.json packages/db/
COPY packages/email/package.json packages/email/
COPY packages/typescript/package.json packages/typescript/
COPY packages/ui/package.json packages/ui/
RUN bun install --frozen-lockfile

COPY . .
ARG DEPLOYMENT_VERSION
ENV DEPLOYMENT_VERSION=$DEPLOYMENT_VERSION
# The release version, such as 0.121.0. Only release images set it; Settings shows it and compares
# it with the latest release.
ARG SNIPTIDE_VERSION
ENV SNIPTIDE_VERSION=$SNIPTIDE_VERSION
# A BuildKit secret avoids retaining the stable Server Actions key in image metadata.
# Next embeds the key in the build output; reuse it for independent builds of the same service.
RUN --mount=type=secret,id=server_actions_key \
    if [ -f /run/secrets/server_actions_key ]; then \
      export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/server_actions_key)"; \
    fi; bun run --filter web build && \
    rm -rf /app/apps/web/.next/standalone/node_modules/.bun/sharp@* \
           /app/apps/web/.next/standalone/node_modules/.bun/@img+sharp* \
           /app/apps/web/.next/standalone/node_modules/sharp \
           /app/apps/web/.next/standalone/node_modules/@img

FROM node:24-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    TELEMETRY_DEPLOYMENT=docker \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    MIGRATIONS_DIR=/app/migrations

# The standalone server, its static assets, the files in public/ (the standalone output leaves
# them out), and the SQL migrations applied on startup.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
COPY --from=build --chown=node:node /app/packages/db/migrations ./migrations
COPY --from=build --chown=node:node /app/scripts/healthcheck.cjs ./healthcheck.cjs

# Data lives in Postgres: set DATABASE_URL (see docker-compose.yml).
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node /app/healthcheck.cjs

CMD ["node", "apps/web/server.js"]
