ARG NODE_VERSION=24.22.1
FROM node:${NODE_VERSION}-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=dependencies /app/node_modules ./node_modules
RUN ./node_modules/.bin/playwright install --with-deps chromium \
    && mkdir /data \
    && chown node:node /data
COPY package.json ./
COPY src ./src
COPY docs ./docs
COPY fixtures ./fixtures
COPY dashboard ./dashboard
USER node
EXPOSE 4317
CMD ["node", "src/start.ts"]
