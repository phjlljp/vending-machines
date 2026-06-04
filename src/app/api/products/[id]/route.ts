import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { products, type NewProduct } from "@/db/schema";
import { handle, notFound, ok, readJson } from "@/lib/api";
import { optInt, optNullableInt, optNullableString, optString } from "@/lib/validate";

type Ctx = { params: Promise<{ id: string }> };

async function findProduct(id: string) {
  const [row] = await db.select().from(products).where(eq(products.id, id)).limit(1);
  if (!row) throw notFound("Product not found");
  return row;
}

/** GET /api/products/:id — read a single product. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  return ok(await findProduct(id));
});

/** PATCH /api/products/:id — update mutable fields. */
export const PATCH = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findProduct(id);
  const body = await readJson(req);

  const patch: Partial<NewProduct> = {};
  const sku = optString(body, "sku", { max: 64 });
  if (sku !== undefined) patch.sku = sku;
  const name = optString(body, "name", { max: 200 });
  if (name !== undefined) patch.name = name;
  const description = optNullableString(body, "description", { max: 1000 });
  if (description !== undefined) patch.description = description;
  const category = optNullableString(body, "category", { max: 120 });
  if (category !== undefined) patch.category = category;
  const unitPriceCents = optInt(body, "unitPriceCents", { min: 0 });
  if (unitPriceCents !== undefined) patch.unitPriceCents = unitPriceCents;
  const lowStockThreshold = optNullableInt(body, "lowStockThreshold", { min: 0 });
  if (lowStockThreshold !== undefined) patch.lowStockThreshold = lowStockThreshold;

  patch.updatedAt = new Date();
  const [row] = await db.update(products).set(patch).where(eq(products.id, id)).returning();
  return ok(row);
});

/** DELETE /api/products/:id — delete a product (referencing slots/sales are nulled). */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const { id } = await params;
  await findProduct(id);
  await db.delete(products).where(eq(products.id, id));
  return ok({ id, deleted: true });
});
