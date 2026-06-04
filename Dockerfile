# Deploy skeleton — portable container, no cloud account required yet.
FROM node:24-slim AS base
WORKDIR /app
ENV NODE_ENV=production

# Install dependencies.
FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci || npm install

# Build the Next.js app.
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Runtime image.
FROM base AS runtime
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/src/db ./src/db
EXPOSE 3000
CMD ["npm", "start"]
