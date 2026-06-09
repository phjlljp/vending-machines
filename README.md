# Vending Ventures — Operating Platform

The software platform for running the best vending machines on the planet: fleet management,
inventory, and sales for operators.

> **Status:** Milestone **M2 — Telemetry & Restocking** (in progress). Builds on the M1 fleet API
> with machine telemetry ingestion: machines report status + stock, and the platform derives and
> surfaces per-machine health. See [Fleet API](#fleet-api-m1) and [Telemetry](#telemetry-m2).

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
| Deploy target  | **Fly.io (Docker + volume)**    | Container + persistent volume keeps SQLite in prod. See [DEPLOYMENT.md](./DEPLOYMENT.md). |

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
| Machines         | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `status`, `locationId`, `q` (name/serial), `health` |
| Products         | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `category`, `q` (name) |
| Locations        | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `region`, `q` (name) |
| Inventory slots  | `GET` list, `POST` create | `GET`, `PATCH`, `DELETE` | `machineId`, `productId`, `lowStock` (+`lowStockThreshold`) |
| Telemetry        | — | `POST`, `GET` at `/api/machines/:id/telemetry` | (`GET`) `status`, `limit` |

Notes:

- `GET /api/machines/:id` embeds the machine's inventory `slots`; `GET /api/locations/:id` embeds its
  `machines`.
- Money is integer **cents** (`unitPriceCents`). Inventory `quantity` may not exceed `capacity`.
- Machine `status` (operator lifecycle) is one of `ONLINE`, `OFFLINE`, `MAINTENANCE`, `DECOMMISSIONED`.
- Machine reads also carry telemetry-derived **`health`** (`ONLINE`/`OFFLINE`/`ERROR`/`UNKNOWN`),
  `lastSeenAt`, and `lastReportedStatus` — see [Telemetry](#telemetry-m2).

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

`npm run db:seed` loads a realistic fleet (5 locations, 10 products, 10 machines, 60 slots) plus
seed telemetry that spreads machines across all four health states to explore these endpoints against.

## Telemetry (M2)

Machines report a heartbeat to `POST /api/machines/:id/telemetry`. A report carries the device's
self-reported `status` (`ONLINE`/`OFFLINE`/`ERROR`), optional error context, an optional `reportedAt`
(ISO-8601 or epoch ms; defaults to receipt time), and an optional `stock` snapshot of slot quantities.

On ingestion the platform:

- persists the report (append-only history, queryable via `GET /api/machines/:id/telemetry`);
- rolls `lastSeenAt` + `lastReportedStatus` onto the machine (older, out-of-order reports don't regress it);
- applies the reported `stock` to the machine's slots by `code` (clamped to `capacity`; unknown codes
  are skipped and reported back in the response).

**Health vs. status.** A machine's operator-managed lifecycle `status` is distinct from its
telemetry-derived **`health`**. Health is computed from telemetry: a machine that hasn't reported
within the staleness window (default 10 min) is `OFFLINE` even if its last report said `ONLINE`; one
that has never reported is `UNKNOWN`. Health is attached to every machine read and is filterable via
`GET /api/machines?health=ERROR`.

```bash
# A machine posts a heartbeat with status + current stock levels
curl -X POST localhost:3000/api/machines/$MACHINE_ID/telemetry \
  -H 'content-type: application/json' \
  -d '{"status":"ONLINE","stock":[{"code":"A1","quantity":7},{"code":"A2","quantity":0}]}'

# Read a machine's recent telemetry (newest first)
curl 'localhost:3000/api/machines/'$MACHINE_ID'/telemetry?limit=20'

# Find machines currently reporting an error
curl 'localhost:3000/api/machines?health=ERROR'
```

## Run with Docker

```bash
docker build -t vending-platform .
docker run --rm -p 3000:3000 -e DATABASE_URL="file:/data/dev.db" -v "$PWD/data:/data" vending-platform
```

The container applies DB migrations on start, then serves on port 3000. Mount a
volume at `/data` (and point `DATABASE_URL` there) so the SQLite DB persists.

## Production deployment

Deploys to **Fly.io** (Docker + persistent volume, SQLite kept as-is). Pushes to
`main` auto-deploy after CI passes. Full setup, required secrets, and ops notes:
**[DEPLOYMENT.md](./DEPLOYMENT.md)**.

## Verify the scaffold

```bash
npm run lint        # lint passes
npm test            # placeholder tests pass
npm run build       # production build succeeds
```

CI runs the equivalent on every push — see [`.github/workflows/ci.yml`](./.github/workflows/ci.yml).
