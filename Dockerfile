# syntax=docker/dockerfile:1
# One image, two roles (APP_ROLE=web|worker), plus a separate one-shot `migrate` target. See docs/ops/company-server.md.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --ignore-scripts

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The standalone web build has no worker, so the worker is bundled next to server.js (Prisma stays external: its engine is in node_modules).
RUN npx prisma generate && npm run build && npm run build:worker

# One-shot: applies pending migrations with the MIGRATOR database role (DIRECT_URL), then exits. Never run inside the web or worker containers, and the
# runtime image below does not contain the Prisma CLI or this role's credentials. The CLI downloads its schema engine here, at build time, not at run time.
FROM build AS migrate
RUN npx prisma --version
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# Full (non-slim) base: includes openssl + ca-certificates required by the Prisma engine, with no apt step at build time.
FROM node:22-bookworm AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# A fixed non-root user (uid 1001). Nothing is written to the image's own filesystem at run time, so it can be mounted read-only (give the container a /tmp).
RUN groupadd --gid 1001 itsm && useradd --uid 1001 --gid 1001 --no-create-home --shell /usr/sbin/nologin itsm
COPY --from=build --chown=1001:1001 /app/.next/standalone ./
COPY --from=build --chown=1001:1001 /app/.next/static ./.next/static
COPY --from=build --chown=1001:1001 /app/public ./public
COPY --chown=1001:1001 docker/entrypoint.sh /entrypoint.sh
USER 1001:1001
EXPOSE 3000
ENTRYPOINT ["/entrypoint.sh"]
