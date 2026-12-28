# Dependabot updates this digest, which is what triggers a rebuild when the base image is patched.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY server/src ./server/src
RUN npm run build:server && npm prune --omit=dev

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS runtime
WORKDIR /app
# The package managers are unused at runtime and account for most of the base image's vulnerabilities.
RUN apk upgrade --no-cache \
  && apk add --no-cache su-exec \
  && rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
ARG VERSION=dev
ENV NODE_ENV=production
ENV APP_VERSION=$VERSION
ENV DB_PATH=/data/rekindle.db
COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/rekindle-entrypoint
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3456
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3456/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["rekindle-entrypoint"]
CMD ["node", "dist/server/src/index.js"]
