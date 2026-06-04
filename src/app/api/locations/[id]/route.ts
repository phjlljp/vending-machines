import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { locations, machines, type NewLocation } from "@/db/schema";
import { handle, notFound, ok, readJson } from "@/lib/api";
import { optNullableString, optString } from "@/lib/validate";

type Ctx = { params: Promise<{ id: string }> };

async function findLocation(id: string) {
  const [row] = await db.select().from(locations).where(eq(locations.id, id)).limit(1);
  if (!row) throw notFound("Location not found");
  return row;
}

/** GET /api/locations/:id — read a single location with its machines. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  const location = await findLocation(id);
  const machineList = await db.select().from(machines).where(eq(machines.locationId, id));
  return ok({ ...location, machines: machineList });
});

/** PATCH /api/locations/:id — update mutable fields. */
export const PATCH = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findLocation(id);
  const body = await readJson(req);

  const patch: Partial<NewLocation> = {};
  const name = optString(body, "name", { max: 200 });
  if (name !== undefined) patch.name = name;
  const address = optNullableString(body, "address", { max: 300 });
  if (address !== undefined) patch.address = address;
  const city = optNullableString(body, "city", { max: 120 });
  if (city !== undefined) patch.city = city;
  const region = optNullableString(body, "region", { max: 120 });
  if (region !== undefined) patch.region = region;

  patch.updatedAt = new Date();
  const [row] = await db.update(locations).set(patch).where(eq(locations.id, id)).returning();
  return ok(row);
});

/** DELETE /api/locations/:id — delete a location (machines' locationId is nulled). */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findLocation(id);
  await db.delete(locations).where(eq(locations.id, id));
  return ok({ id, deleted: true });
});
