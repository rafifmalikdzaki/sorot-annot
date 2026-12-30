FROM node:22-alpine AS base
RUN corepack enable && addgroup -S sorot && adduser -S sorot -G sorot
WORKDIR /app
COPY --chown=sorot:sorot . .
RUN pnpm install --frozen-lockfile
USER sorot
ENV HOST=0.0.0.0
ENV PORT=3000
ENV SOROT_DATA=/data
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "--experimental-strip-types", "apps/server/src/cli.ts", "start"]
