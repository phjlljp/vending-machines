# Deployment

The platform deploys to **[Fly.io](https://fly.io)** as a Docker container with a
persistent volume for its SQLite database.

- **Live URL (after first deploy):** https://vending-ventures-platform.fly.dev
- **Health check:** https://vending-ventures-platform.fly.dev/api/health

## Why Fly.io + SQLite (not Postgres)

The app stores state in SQLite via Node's built-in `node:sqlite`
(`src/db/client.ts`). Fly.io supports a persistent volume, so we keep SQLite
unchanged — no Postgres migration or driver swap. `DATABASE_URL` points at a
file on the mounted volume; the DB survives deploys and restarts.

This is the simplest production path today. If write throughput or
multi-instance scaling becomes a requirement, migrate to managed Postgres (the
DB driver is isolated to one module — see `ARCHITECTURE.md`).

> **SQLite ⇒ single machine.** All state lives in one file on one volume. The
> app must run exactly **one** instance. `fly.toml` pins `min_machines_running = 1`
> and the deploy passes `--ha=false`. Do **not** `fly scale count > 1` or add a
> second volume — instances would diverge.

## How it deploys

- `.github/workflows/ci.yml` — lint / typecheck / test / build on every push & PR.
- `.github/workflows/deploy.yml` — runs **after CI succeeds on `main`**
  (`workflow_run` trigger), then:
  1. creates the Fly app if missing (idempotent),
  2. creates the `data` volume if missing (idempotent),
  3. `flyctl deploy --remote-only --ha=false`.
- On container start the image runs `npm run db:migrate` (applies any new
  Drizzle migrations to the volume DB) and then `npm start`. Migrations are
  idempotent and tracked in a `__migrations` table.

So the steady-state flow is: **merge to `main` → CI passes → auto-deploy.**

## Required GitHub Actions secret

| Secret          | What it is                                   | How to get it                    |
| --------------- | -------------------------------------------- | -------------------------------- |
| `FLY_API_TOKEN` | Fly.io deploy token (org-scoped recommended) | `fly tokens create org personal` |

No other secrets are required for the current `stub` payments provider. A real
payments provider (Stripe etc.) is gated behind security review + CEO sign-off
(see VEN-8) and would add its own secrets at that time.

## One-time account setup (board / CEO)

Deploying requires a Fly.io account (free allowance covers a single
`shared-cpu-1x` machine + a small volume; a card on file is required even on the
free tier).

1. Create / sign in to the Fly.io org.
2. Generate a token: `fly tokens create org personal`.
3. Add it to the GitHub repo as the `FLY_API_TOKEN` Actions secret
   (Settings → Secrets and variables → Actions).

That's it — the first push to `main` after the secret exists provisions the app
and volume automatically and goes live. No manual `fly` commands needed.

If the org is not named `personal`, update `FLY_ORG` in `deploy.yml` (and `app`
in `fly.toml` if the chosen app name is taken — names are globally unique).

## Configuration reference (`fly.toml`)

| Setting         | Value                  |
| --------------- | ---------------------- |
| `DATABASE_URL`  | `file:/data/dev.db`    |
| `NODE_ENV`      | `production`           |
| `PAYMENTS_PROVIDER` | `stub`             |
| Volume mount    | `data` → `/data`       |
| Internal port   | `3000`                 |
| Health check    | `GET /api/health`      |
| Region          | `iad` (US East)        |

## Seeding demo data (optional)

A fresh volume starts with an empty (migrated) database, so the UI will show no
machines until data is added. To load demo data for the team to explore:

```bash
fly ssh console --app vending-ventures-platform -C "npm run db:seed"
```

## Manual deploy / ops (optional)

With `flyctl` installed and authenticated locally:

```bash
fly deploy --ha=false          # deploy current code
fly logs                       # tail logs
fly status                     # machine + volume status
fly ssh console                # shell into the running machine
```
