import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { inventorySlots, machines, telemetryEvents } from "@/db/schema";
import { TELEMETRY_STATUSES } from "@/db/enums";
import { badRequest, created, handle, notFound, ok, readJson } from "@/lib/api";
import { withHealth } from "@/lib/health";
import { optString, optTimestamp, reqEnum, reqInt, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 500;

async function findMachine(id: string) {
  const [row] = await db.select().from(machines).where(eq(machines.id, id)).limit(1);
  if (!row) throw notFound("Machine not found");
  return row;
}

/** Parse and validate the optional `stock` array from a telemetry body. */
function parseStock(body: Record<string, unknown>): { code: string; quantity: number }[] {
  const raw = body.stock;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw badRequest(`"stock" must be an array of { code, quantity }`);
  return raw.map((entry, i) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw badRequest(`"stock[${i}]" must be an object with "code" and "quantity"`);
    }
    const e = entry as Record<string, unknown>;
    return {
      code: reqString(e, "code", { max: 16 }),
      quantity: reqInt(e, "quantity", { min: 0 }),
    };
  });
}

/**
 * POST /api/machines/:id/telemetry — a machine reports a telemetry heartbeat.
 *
 * Body: { status, errorCode?, message?, reportedAt?, stock?: [{ code, quantity }] }
 *
 * Persists the report, rolls the latest status/last-seen onto the machine, and
 * applies any reported stock to the machine's slots (clamped to capacity;
 * unknown slot codes are skipped and reported back). Returns the stored event,
 * the machine's derived health, and a stock-application summary.
 */
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const machine = await findMachine(id);
  const body = await readJson(req);

  const status = reqEnum(body, "status", TELEMETRY_STATUSES);
  const errorCode = optString(body, "errorCode", { max: 64 });
  const message = optString(body, "message", { max: 1000 });
  const reportedAt = optTimestamp(body, "reportedAt") ?? new Date();
  const stock = parseStock(body);

  // Apply reported stock to the machine's slots, matched by slot code.
  const slots = await db.select().from(inventorySlots).where(eq(inventorySlots.machineId, id));
  const slotByCode = new Map(slots.map((s) => [s.code, s]));

  const applied: { code: string; quantity: number; clamped: boolean }[] = [];
  const skipped: { code: string; reason: string }[] = [];
  for (const entry of stock) {
    const slot = slotByCode.get(entry.code);
    if (!slot) {
      skipped.push({ code: entry.code, reason: "no slot with that code on this machine" });
      continue;
    }
    const clampedQty = Math.min(entry.quantity, slot.capacity);
    await db
      .update(inventorySlots)
      .set({ quantity: clampedQty, updatedAt: reportedAt })
      .where(eq(inventorySlots.id, slot.id));
    applied.push({
      code: entry.code,
      quantity: clampedQty,
      clamped: clampedQty !== entry.quantity,
    });
  }

  const [event] = await db
    .insert(telemetryEvents)
    .values({
      machineId: id,
      status,
      errorCode,
      message,
      reportedStock: stock.length ? JSON.stringify(stock) : null,
      reportedAt,
    })
    .returning();

  // Roll the latest report onto the machine. Don't move backwards in time if a
  // delayed/out-of-order heartbeat arrives with an older reportedAt.
  const isNewer = !machine.lastSeenAt || reportedAt.getTime() >= machine.lastSeenAt.getTime();
  let updatedMachine = machine;
  if (isNewer) {
    const [row] = await db
      .update(machines)
      .set({ lastSeenAt: reportedAt, lastReportedStatus: status, updatedAt: new Date() })
      .where(eq(machines.id, id))
      .returning();
    updatedMachine = row;
  }

  return created({
    event,
    machine: withHealth(updatedMachine),
    stock: { applied, skipped },
  });
});

/** GET /api/machines/:id/telemetry — recent telemetry history (newest first). */
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findMachine(id);

  const url = new URL(req.url);
  const limitParam = url.searchParams.get("limit");
  let limit = DEFAULT_HISTORY_LIMIT;
  if (limitParam !== null) {
    const parsed = Number(limitParam);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_HISTORY_LIMIT) {
      throw badRequest(`"limit" must be an integer between 1 and ${MAX_HISTORY_LIMIT}`);
    }
    limit = parsed;
  }
  const status = url.searchParams.get("status");
  if (status && !TELEMETRY_STATUSES.includes(status as (typeof TELEMETRY_STATUSES)[number])) {
    throw badRequest(`"status" must be one of: ${TELEMETRY_STATUSES.join(", ")}`);
  }

  const filters = [eq(telemetryEvents.machineId, id)];
  if (status) filters.push(eq(telemetryEvents.status, status));

  const rows = await db
    .select()
    .from(telemetryEvents)
    .where(and(...filters))
    .orderBy(desc(telemetryEvents.reportedAt))
    .limit(limit);

  return ok(rows);
});
