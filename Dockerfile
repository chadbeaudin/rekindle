FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY server/src ./server/src
RUN npm run build:server

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV DB_PATH=/data/rekindle.db
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3456
CMD ["node", "dist/server/src/index.js"]
