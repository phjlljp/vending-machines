import { and, asc, eq, like, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { locations } from "@/db/schema";
import { created, handle, ok, readJson } from "@/lib/api";
import { optString, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

/** GET /api/locations — list locations, optionally filtered by region or name. */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const region = url.searchParams.get("region");
  const q = url.searchParams.get("q");

  const filters: SQL[] = [];
  if (region) filters.push(eq(locations.region, region));
  if (q) filters.push(like(locations.name, `%${q}%`));

  const rows = await db
    .select()
    .from(locations)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(asc(locations.name));

  return ok(rows);
});

/** POST /api/locations — create a location. */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  const [row] = await db
    .insert(locations)
    .values({
      name: reqString(body, "name", { max: 200 }),
      address: optString(body, "address", { max: 300 }),
      city: optString(body, "city", { max: 120 }),
      region: optString(body, "region", { max: 120 }),
    })
    .returning();
  return created(row);
});
