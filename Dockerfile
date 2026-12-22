FROM node:24-bookworm-slim AS web-build
WORKDIR /app
RUN npm install --global pnpm@10.8.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY app app
COPY assets assets
COPY components components
COPY public public
COPY server server
COPY shared shared
COPY theme theme
COPY app.json app.config.js tsconfig.json ./
RUN CI=1 EXPO_NO_TELEMETRY=1 pnpm exec expo export --platform web --output-dir dist

FROM node:24-bookworm-slim AS api-dependencies
WORKDIR /app/services/pilot-api
COPY services/pilot-api/package.json services/pilot-api/package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=10000 EXPO_WEB_DIR=/app/dist
COPY --from=web-build /app/dist ./dist
COPY db ./db
COPY scripts/render-start.sh ./scripts/render-start.sh
COPY server ./server
COPY services ./services
COPY shared ./shared
COPY --from=api-dependencies /app/services/pilot-api/node_modules ./services/pilot-api/node_modules
USER node
EXPOSE 10000
CMD ["sh", "scripts/render-start.sh"]
