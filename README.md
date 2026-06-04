# Vending Ventures — Operating Platform

The software platform for running the best vending machines on the planet: fleet management,
inventory, and sales for operators.

> **Status:** Milestone **M1 — Fleet Management**. Builds on the M0 foundation with the fleet data
> model and a JSON API for machines, products, locations, and inventory. See [Fleet API](#fleet-api-m1).

## Tech stack (thesis)

A boring, productive, full-stack TypeScript stack so every later milestone moves fast:

| Concern        | Choice                          | Why |
| -------------- | ------------------------------- | --- |
| Language       | **TypeScript**                  | One language across UI, API, and scripts. |
| Web framework  | **Next.js (App Router)**        | Operator web app **and** API routes in one deployable app. |
| Data layer     | **Drizzle ORM**                 | Type-safe queries + SQL migrations generated from a TS schema. |
| Database (dev) | **`node:sqlite`** (built-in)    | Zero external services *and* zero native/binary downloads — clone, install, run. |
| Database (prod)| **Postgres** (planned)          | Swap one driver module; schema and queries stay the same. |
| Tests          | **Vitest**                      | Fast, TS-native, minimal config. |
| Lint / format  | **ESLint** + **Prettier**       | Standard, boring, autofixable. |
| CI             | **GitHub Actions**              | Build + lint + typecheck + test on every push/PR. |
| Deploy target  | **Container (Dockerfile)**      | Portable; no cloud account required yet. |

> **Why `node:sqlite` and not `better-sqlite3`/Prisma?** This stack avoids any
> dependency that downloads native binaries at install time, so it installs and
> runs in locked-down/offline environments. Node 20+'s built-in SQLite is wired
> to Drizzle via its `sqlite-proxy` driver (see `src/db/client.ts`).

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the deeper rationale and data model.

## Prerequisites

- Node.js 20+ (developed on Node 24)
- npm 10+

## Quick start

```bash
npm install                 # install deps
cp .env.example .env        # local SQLite DATABASE_URL
npm run db:generate         # generate SQL migrations from the schema (committed; safe to re-run)
npm run db:migrate          # create the SQLite DB + apply migrations
npm run db:seed             # optional: insert sample fleet data
npm run dev                 # start the dev server at http://localhost:3000
```

Health check: `curl http://localhost:3000/api/health` → `{"status":"ok",...}`

## Common commands

| Command              | What it does                                  |
| -------------------- | --------------------------------------------- |
| `npm run dev`        | Run the app locally (hot reload).             |
| `npm run build`      | Production build.                             |
| `npm start`          | Run the production build.                     |
| `npm run lint`       | ESLint.                                       |
| `npm run format`     | Prettier (write).                             |
| `npm run typecheck`  | TypeScript, no emit.                          |
| `npm test`           | Vitest (run once).                            |
| `npm run db:generate`| Generate SQL migrations from the schema.      |
| `npm run db:migrate` | Apply migrations to the local database.       |
| `npm run db:seed`    | Seed sample data.                             |

A `Makefile` mirrors the most common targets (`make install`, `make dev`, `make run`, `make test`,
`make lint`) for those who prefer `make`. The npm scripts above are the source of truth.

## Fleet API (M1)

JSON API served from the same Next.js app under `/api`. All responses are wrapped in an envelope:
success returns `{ "data": ... }`; errors return `{ "error": { "message", "details" } }` with an
appropriate status (`400` validation, `404` not found, `409` unique conflict).

| Resource         | Collection (`/api/...`) | Item (`/api/.../:id`) | List filters |
| ---------------- | ----------------------- | --------------------- | ------------ |
| Machines         | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `status`, `locationId`, `q` (name/serial) |
| Products         | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `category`, `q` (name) |
| Locations        | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `region`, `q` (name) |
| Inventory slots  | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `machineId`, `productId`, `lowStock` (+`lowStockThreshold`) |

Notes:

- `GET /api/machines/:id` embeds the machine's inventory `slots`; `GET /api/locations/:id` embeds its
  `machines`.
- Money is integer **cents** (`unitPriceCents`). Inventory `quantity` may not exceed `capacity`.
- Machine `status` is one of `ONLINE`, `OFFLINE`, `MAINTENANCE`, `DECOMMISSIONED`.

Examples:

```bash
# Create a product, then a machine, then stock a slot
curl -X POST localhost:3000/api/products \
  -H 'content-type: application/json' \
  -d '{"sku":"WTR-500","name":"Spring Water 500ml","category":"Drinks","unitPriceCents":150}'

curl -X POST localhost:3000/api/machines \
  -H 'content-type: application/json' \
  -d '{"name":"Lobby Machine 1","serialNumber":"VV-0001","status":"ONLINE"}'

# List only online machines
curl 'localhost:3000/api/machines?status=ONLINE'

# Find near-empty slots across the fleet
curl 'localhost:3000/api/inventory-slots?lowStock=true&lowStockThreshold=3'
```

`npm run db:seed` loads a realistic fleet (5 locations, 10 products, 10 machines, 60 slots) to explore
these endpoints against.

## Run with Docker

```bash
docker build -t vending-platform .
docker run --rm -p 3000:3000 vending-platform
```

## Verify the scaffold

```bash
npm run lint        # lint passes
npm test            # placeholder tests pass
npm run build       # production build succeeds
```

CI runs the equivalent on every push — see [`.github/workflows/ci.yml`](./.github/workflows/ci.yml).
