import { and, asc, eq, like, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { products } from "@/db/schema";
import { created, handle, ok, readJson } from "@/lib/api";
import { optInt, optString, reqInt, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

/** GET /api/products — list catalog products, optionally filtered by category or name/sku. */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const category = url.searchParams.get("category");
  const q = url.searchParams.get("q");

  const filters: SQL[] = [];
  if (category) filters.push(eq(products.category, category));
  if (q) filters.push(like(products.name, `%${q}%`));

  const rows = await db
    .select()
    .from(products)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(asc(products.name));

  return ok(rows);
});

/** POST /api/products — create a catalog product. */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  const [row] = await db
    .insert(products)
    .values({
      sku: reqString(body, "sku", { max: 64 }),
      name: reqString(body, "name", { max: 200 }),
      description: optString(body, "description", { max: 1000 }),
      category: optString(body, "category", { max: 120 }),
      unitPriceCents: reqInt(body, "unitPriceCents", { min: 0 }),
      lowStockThreshold: optInt(body, "lowStockThreshold", { min: 0 }),
    })
    .returning();
  return created(row);
});
