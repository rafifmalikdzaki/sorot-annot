FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @sorot/web build

FROM node:22-alpine AS runtime
RUN addgroup -S sorot && adduser -S sorot -G sorot
WORKDIR /app
COPY --from=builder --chown=sorot:sorot /app /app
USER sorot
ENV HOST=0.0.0.0
ENV PORT=3000
ENV SOROT_DATA=/data
ENV SOROT_WEB_DIR=/app/apps/web/dist
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "--experimental-strip-types", "apps/server/src/cli.ts", "start"]
