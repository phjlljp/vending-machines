import { and, asc, eq, lte, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { inventorySlots } from "@/db/schema";
import { badRequest, created, handle, ok, readJson } from "@/lib/api";
import { optInt, optNullableInt, optString, reqInt, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

const DEFAULT_LOW_STOCK_THRESHOLD = 3;

/** GET /api/inventory-slots — list slots, optionally filtered by machine, product, or low stock. */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const machineId = url.searchParams.get("machineId");
  const productId = url.searchParams.get("productId");
  const lowStock = url.searchParams.get("lowStock") === "true";
  const thresholdParam = url.searchParams.get("lowStockThreshold");

  const filters: SQL[] = [];
  if (machineId) filters.push(eq(inventorySlots.machineId, machineId));
  if (productId) filters.push(eq(inventorySlots.productId, productId));
  if (lowStock) {
    const threshold = thresholdParam ? Number(thresholdParam) : DEFAULT_LOW_STOCK_THRESHOLD;
    if (!Number.isInteger(threshold) || threshold < 0) {
      throw badRequest(`"lowStockThreshold" must be a non-negative integer`);
    }
    filters.push(lte(inventorySlots.quantity, threshold));
  }

  const rows = await db
    .select()
    .from(inventorySlots)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(asc(inventorySlots.machineId), asc(inventorySlots.code));

  return ok(rows);
});

/** POST /api/inventory-slots — create a slot in a machine. */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  const capacity = optInt(body, "capacity", { min: 0 });
  const quantity = optInt(body, "quantity", { min: 0 });
  const lowStockThreshold = optNullableInt(body, "lowStockThreshold", { min: 0 });
  const effectiveCapacity = capacity ?? 10;
  if (quantity !== undefined && quantity > effectiveCapacity) {
    throw badRequest(`"quantity" (${quantity}) must not exceed capacity (${effectiveCapacity})`);
  }

  const [row] = await db
    .insert(inventorySlots)
    .values({
      machineId: reqString(body, "machineId"),
      code: reqString(body, "code", { max: 16 }),
      productId: optString(body, "productId"),
      capacity,
      quantity,
      lowStockThreshold: lowStockThreshold ?? undefined,
    })
    .returning();
  return created(row);
});
