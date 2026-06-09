# Production container for the Vending Ventures platform.
#
# Multi-stage: install full deps (build needs typescript; runtime needs tsx to
# apply migrations) -> build Next.js -> slim runtime. Migrations run on start
# against the SQLite file on the mounted volume (DATABASE_URL=file:/data/...).
FROM node:24-slim AS base
WORKDIR /app

# Install dependencies.
# NOTE: install dev deps explicitly with --include=dev. `next build` needs
# typescript and `npm run db:migrate` needs tsx — both are devDependencies. We
# must not let a NODE_ENV=production environment silently omit them (which is
# exactly what broke the previous skeleton Dockerfile).
FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci --include=dev || npm install --include=dev

# Build the Next.js app.
FROM base AS build
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Runtime image.
FROM base AS runtime
ENV NODE_ENV=production
# Full node_modules carried over so tsx is available for the startup migration.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/src/db ./src/db
COPY --from=build /app/tsconfig.json ./tsconfig.json
EXPOSE 3000
# Apply migrations against the (possibly empty) volume DB, then serve. Fail fast
# if migrations fail so a broken deploy never serves traffic.
CMD ["sh", "-c", "npm run db:migrate && npm start"]
