ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts --no-fund --no-audit
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --include=dev --ignore-scripts --no-fund --no-audit
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY generator-templates ./generator-templates
COPY web ./web
RUN npm run build && npm --prefix web run build
RUN npm prune --omit=dev --ignore-scripts --no-fund --no-audit
RUN node -e "new (require('better-sqlite3'))(':memory:').close(); require('@napi-rs/canvas').createCanvas(2, 2)"

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
ENV STATIC_WEB_ROOT=/app/web/dist
COPY package.json package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
COPY --from=build /app/generator-templates ./generator-templates
RUN mkdir -p /app/uploads /app/data /app/generated && chown node:node /app/uploads /app/data /app/generated
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
