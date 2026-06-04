import { and, asc, eq, like, or, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { machines } from "@/db/schema";
import { MACHINE_HEALTHS, MACHINE_STATUSES } from "@/db/enums";
import { badRequest, created, handle, ok, readJson } from "@/lib/api";
import { withHealth } from "@/lib/health";
import { optEnum, optString, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

/**
 * GET /api/machines — list machines, optionally filtered by status, location,
 * name/serial, or derived health. Each row carries telemetry-derived health.
 */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const locationId = url.searchParams.get("locationId");
  const q = url.searchParams.get("q");
  const health = url.searchParams.get("health");

  const filters: SQL[] = [];
  if (status) {
    if (!MACHINE_STATUSES.includes(status as (typeof MACHINE_STATUSES)[number])) {
      throw badRequest(`"status" must be one of: ${MACHINE_STATUSES.join(", ")}`);
    }
    filters.push(eq(machines.status, status));
  }
  if (locationId) filters.push(eq(machines.locationId, locationId));
  if (q) {
    const term = `%${q}%`;
    filters.push(or(like(machines.name, term), like(machines.serialNumber, term)) as SQL);
  }
  if (health && !MACHINE_HEALTHS.includes(health as (typeof MACHINE_HEALTHS)[number])) {
    throw badRequest(`"health" must be one of: ${MACHINE_HEALTHS.join(", ")}`);
  }

  const rows = await db
    .select()
    .from(machines)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(asc(machines.name));

  // Health is derived (depends on "now" + a staleness rule), so it's computed
  // here and filtered in-process rather than in SQL.
  const now = new Date();
  const withHealthRows = rows.map((m) => withHealth(m, now));
  return ok(health ? withHealthRows.filter((m) => m.health === health) : withHealthRows);
});

/** POST /api/machines — register a machine in the fleet. */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  const [row] = await db
    .insert(machines)
    .values({
      name: reqString(body, "name", { max: 200 }),
      model: optString(body, "model", { max: 120 }),
      serialNumber: reqString(body, "serialNumber", { max: 120 }),
      status: optEnum(body, "status", MACHINE_STATUSES),
      locationId: optString(body, "locationId"),
    })
    .returning();
  return created(row);
});
