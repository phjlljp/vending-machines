import { and, gte, lte, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { machines, products, salesTransactions } from "@/db/schema";
import { badRequest, handle, ok } from "@/lib/api";
import { computeSalesAnalytics } from "@/lib/analytics";

export const dynamic = "force-dynamic";

const DEFAULT_TOP_N = 5;
const MAX_TOP_N = 50;

/**
 * GET /api/analytics/sales — revenue, top sellers, daily series, and demand.
 *
 * Optional filters: `from`/`to` (ISO or epoch-millis on `occurredAt`) and
 * `topN` (1–50, default 5). Aggregation lives in `lib/analytics.ts`; this
 * handler just loads the matching sales, attaches machine/product names for
 * display, and returns the computed summary. Only `COMPLETED` sales count
 * toward the figures (see the lib for the accounting rules).
 */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);

  const filters: SQL[] = [];
  const from = parseTimeParam(url.searchParams.get("from"), "from");
  if (from) filters.push(gte(salesTransactions.occurredAt, from));
  const to = parseTimeParam(url.searchParams.get("to"), "to");
  if (to) filters.push(lte(salesTransactions.occurredAt, to));

  let topN = DEFAULT_TOP_N;
  const topNParam = url.searchParams.get("topN");
  if (topNParam !== null) {
    const parsed = Number(topNParam);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TOP_N) {
      throw badRequest(`"topN" must be an integer between 1 and ${MAX_TOP_N}`);
    }
    topN = parsed;
  }

  const [sales, machineRows, productRows] = await Promise.all([
    db
      .select()
      .from(salesTransactions)
      .where(filters.length ? and(...filters) : undefined),
    db.select({ id: machines.id, name: machines.name }).from(machines),
    db.select({ id: products.id, name: products.name }).from(products),
  ]);

  const machineNames = new Map(machineRows.map((m) => [m.id, m.name]));
  const productNames = new Map(productRows.map((p) => [p.id, p.name]));

  const analytics = computeSalesAnalytics(sales, { topN, machineNames, productNames });

  return ok({
    range: {
      from: from ? from.toISOString() : null,
      to: to ? to.toISOString() : null,
    },
    ...analytics,
  });
});

/** Parse an ISO-8601 or epoch-millis query param into a Date, or `null`. */
function parseTimeParam(value: string | null, key: string): Date | null {
  if (value === null) return null;
  const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  if (Number.isNaN(ms)) {
    throw badRequest(`"${key}" must be an ISO-8601 date or epoch-millis`);
  }
  return new Date(ms);
}
