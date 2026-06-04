import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { inventorySlots, machines, type NewMachine } from "@/db/schema";
import { MACHINE_STATUSES } from "@/db/enums";
import { handle, notFound, ok, readJson } from "@/lib/api";
import { withHealth } from "@/lib/health";
import { optEnum, optNullableString, optString } from "@/lib/validate";

type Ctx = { params: Promise<{ id: string }> };

async function findMachine(id: string) {
  const [row] = await db.select().from(machines).where(eq(machines.id, id)).limit(1);
  if (!row) throw notFound("Machine not found");
  return row;
}

/** GET /api/machines/:id — read a single machine with its inventory slots. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  const machine = await findMachine(id);
  const slots = await db
    .select()
    .from(inventorySlots)
    .where(eq(inventorySlots.machineId, id))
    .orderBy(asc(inventorySlots.code));
  return ok({ ...withHealth(machine), slots });
});

/** PATCH /api/machines/:id — update mutable fields. */
export const PATCH = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findMachine(id);
  const body = await readJson(req);

  const patch: Partial<NewMachine> = {};
  const name = optString(body, "name", { max: 200 });
  if (name !== undefined) patch.name = name;
  const model = optNullableString(body, "model", { max: 120 });
  if (model !== undefined) patch.model = model;
  const serialNumber = optString(body, "serialNumber", { max: 120 });
  if (serialNumber !== undefined) patch.serialNumber = serialNumber;
  const status = optEnum(body, "status", MACHINE_STATUSES);
  if (status !== undefined) patch.status = status;
  const locationId = optNullableString(body, "locationId");
  if (locationId !== undefined) patch.locationId = locationId;

  patch.updatedAt = new Date();
  const [row] = await db.update(machines).set(patch).where(eq(machines.id, id)).returning();
  return ok(row);
});

/** DELETE /api/machines/:id — decommission/remove a machine (its slots cascade). */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findMachine(id);
  await db.delete(machines).where(eq(machines.id, id));
  return ok({ id, deleted: true });
});
