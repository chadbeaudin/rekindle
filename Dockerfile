FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY server/src ./server/src
RUN npm run build:server

FROM node:22-slim
WORKDIR /app
ARG VERSION=dev
ENV NODE_ENV=production
ENV APP_VERSION=$VERSION
ENV DB_PATH=/data/rekindle.db
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/rekindle-entrypoint
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3456
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3456/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["rekindle-entrypoint"]
CMD ["node", "dist/server/src/index.js"]
