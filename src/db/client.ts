import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";

/**
 * Database client.
 *
 * Runs on Node's built-in `node:sqlite` (zero external binaries) wired to
 * Drizzle via its `sqlite-proxy` driver. `setReturnArrays(true)` gives Drizzle
 * the positional row format it expects.
 *
 * For production we swap this single module for a Postgres driver
 * (`drizzle-orm/node-postgres`); the schema and queries stay the same.
 */

function resolveDbPath(): string {
  const url = process.env.DATABASE_URL ?? "file:./dev.db";
  return url.startsWith("file:") ? url.slice("file:".length) : url;
}

const globalForDb = globalThis as unknown as {
  __sqlite?: DatabaseSync;
};

function openSqlite(): DatabaseSync {
  if (globalForDb.__sqlite) return globalForDb.__sqlite;
  const db = new DatabaseSync(resolveDbPath());
  db.exec("PRAGMA foreign_keys = ON;");
  if (process.env.NODE_ENV !== "production") {
    globalForDb.__sqlite = db;
  }
  return db;
}

export const sqlite = openSqlite();

export const db = drizzle(
  async (sqlText, params, method) => {
    const stmt = sqlite.prepare(sqlText);
    if (method === "run") {
      stmt.run(...params);
      return { rows: [] };
    }
    stmt.setReturnArrays(true);
    if (method === "get") {
      const row = stmt.get(...params) as unknown as unknown[] | undefined;
      return { rows: row ?? [] };
    }
    return { rows: stmt.all(...params) as unknown as unknown[][] };
  },
  { schema },
);

export { schema };
