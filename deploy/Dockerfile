# syntax=docker/dockerfile:1
# Multi-stage, non-root, PocketBase-style single-container build for Sorot (Web UI + API + SQLite/Postgres)

FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/server ./apps/server
RUN pnpm install --frozen-lockfile && pnpm --filter @sorot/web build

FROM node:22-alpine AS runtime
RUN addgroup -S sorot && adduser -S sorot -G sorot
WORKDIR /app
COPY --from=builder --chown=sorot:sorot /app/package.json ./
COPY --from=builder --chown=sorot:sorot /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=sorot:sorot /app/node_modules ./node_modules
COPY --from=builder --chown=sorot:sorot /app/packages ./packages
COPY --from=builder --chown=sorot:sorot /app/apps/server ./apps/server
COPY --from=builder --chown=sorot:sorot /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /data && chown -R sorot:sorot /data

USER sorot
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV SOROT_DATA=/data
ENV SOROT_WEB_DIR=/app/apps/web/dist

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["node", "--experimental-strip-types", "apps/server/bin/sorot.mjs"]
CMD ["start"]
