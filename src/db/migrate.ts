import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Apply Drizzle-generated SQL migrations using node:sqlite.
 *
 * drizzle-kit writes `<tag>.sql` files plus `meta/_journal.json` into ./drizzle.
 * We apply each journal entry's SQL once, tracking applied tags in a
 * `__migrations` table so re-running is a no-op.
 */

const MIGRATIONS_DIR = join(process.cwd(), "drizzle");

function resolveDbPath(): string {
  const url = process.env.DATABASE_URL ?? "file:./dev.db";
  return url.startsWith("file:") ? url.slice("file:".length) : url;
}

type JournalEntry = { idx: number; tag: string };

function loadMigrations(): { tag: string; statements: string[] }[] {
  if (!existsSync(MIGRATIONS_DIR)) {
    throw new Error(
      `No migrations directory at ${MIGRATIONS_DIR}. Run \`npm run db:generate\` first.`,
    );
  }

  const journalPath = join(MIGRATIONS_DIR, "meta", "_journal.json");
  const entries: JournalEntry[] = existsSync(journalPath)
    ? JSON.parse(readFileSync(journalPath, "utf8")).entries
    : readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f, idx) => ({ idx, tag: f.replace(/\.sql$/, "") }));

  return entries
    .sort((a, b) => a.idx - b.idx)
    .map((entry) => ({
      tag: entry.tag,
      statements: readFileSync(join(MIGRATIONS_DIR, `${entry.tag}.sql`), "utf8")
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean),
    }));
}

/** Apply any unapplied migrations to an open connection. Returns count applied. */
export function applyMigrations(db: DatabaseSync): number {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(
    "CREATE TABLE IF NOT EXISTS __migrations (tag TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);",
  );

  const applied = new Set(
    db
      .prepare("SELECT tag FROM __migrations")
      .all()
      .map((r) => (r as { tag: string }).tag),
  );

  let count = 0;
  for (const { tag, statements } of loadMigrations()) {
    if (applied.has(tag)) continue;
    for (const statement of statements) {
      db.exec(statement);
    }
    db.prepare("INSERT INTO __migrations (tag, applied_at) VALUES (?, ?)").run(
      tag,
      Math.floor(Date.now() / 1000),
    );
    count += 1;
    console.log(`Applied migration: ${tag}`);
  }
  return count;
}

/** Open the configured database file and apply migrations. */
export function runMigrations(dbPath = resolveDbPath()): number {
  const db = new DatabaseSync(dbPath);
  const count = applyMigrations(db);
  db.close();
  return count;
}

const invokedDirectly = process.argv[1]?.endsWith("migrate.ts");
if (invokedDirectly) {
  const n = runMigrations();
  console.log(n === 0 ? "Database already up to date." : `Applied ${n} migration(s).`);
}
