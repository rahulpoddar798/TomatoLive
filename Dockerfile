FROM node:22.20.0-bookworm-slim AS base
WORKDIR /app
RUN npm install --global npm@11.14.1 --no-fund --no-audit
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci --no-fund --no-audit
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production
RUN npm ci --omit=dev --no-fund --no-audit && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
