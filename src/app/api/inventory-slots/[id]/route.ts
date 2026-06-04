import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { inventorySlots, type NewInventorySlot } from "@/db/schema";
import { badRequest, handle, notFound, ok, readJson } from "@/lib/api";
import { optInt, optNullableInt, optNullableString, optString } from "@/lib/validate";

type Ctx = { params: Promise<{ id: string }> };

async function findSlot(id: string) {
  const [row] = await db.select().from(inventorySlots).where(eq(inventorySlots.id, id)).limit(1);
  if (!row) throw notFound("Inventory slot not found");
  return row;
}

/** GET /api/inventory-slots/:id — read a single slot. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  return ok(await findSlot(id));
});

/** PATCH /api/inventory-slots/:id — update slot assignment, capacity, or quantity (restock). */
export const PATCH = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const current = await findSlot(id);
  const body = await readJson(req);

  const patch: Partial<NewInventorySlot> = {};
  const code = optString(body, "code", { max: 16 });
  if (code !== undefined) patch.code = code;
  const productId = optNullableString(body, "productId");
  if (productId !== undefined) patch.productId = productId;
  const capacity = optInt(body, "capacity", { min: 0 });
  if (capacity !== undefined) patch.capacity = capacity;
  const quantity = optInt(body, "quantity", { min: 0 });
  if (quantity !== undefined) patch.quantity = quantity;
  const lowStockThreshold = optNullableInt(body, "lowStockThreshold", { min: 0 });
  if (lowStockThreshold !== undefined) patch.lowStockThreshold = lowStockThreshold;

  const effectiveCapacity = capacity ?? current.capacity;
  const effectiveQuantity = quantity ?? current.quantity;
  if (effectiveQuantity > effectiveCapacity) {
    throw badRequest(
      `"quantity" (${effectiveQuantity}) must not exceed capacity (${effectiveCapacity})`,
    );
  }

  patch.updatedAt = new Date();
  const [row] = await db
    .update(inventorySlots)
    .set(patch)
    .where(eq(inventorySlots.id, id))
    .returning();
  return ok(row);
});

/** DELETE /api/inventory-slots/:id — remove a slot. */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findSlot(id);
  await db.delete(inventorySlots).where(eq(inventorySlots.id, id));
  return ok({ id, deleted: true });
});
