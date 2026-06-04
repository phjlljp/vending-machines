import { and, asc, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { inventorySlots, machines, products, salesTransactions } from "@/db/schema";
import { PAYMENT_METHODS, TRANSACTION_STATUSES } from "@/db/enums";
import { badRequest, conflict, created, handle, notFound, ok, readJson } from "@/lib/api";
import { lineTotalCents } from "@/lib/money";
import { optEnum, optInt, optString, optTimestamp, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

/**
 * POST /api/sales — record a sale and decrement the slot's inventory.
 *
 * Body: {
 *   machineId,                         // required
 *   slotId? | productId?,              // identify what sold (slot preferred)
 *   quantity?  = 1,
 *   unitPriceCents?,                   // override; defaults to the product price
 *   paymentMethod? = "UNKNOWN",
 *   status?        = "COMPLETED",
 *   occurredAt?                        // ISO string or epoch-millis
 * }
 *
 * A `COMPLETED` sale decrements the resolved slot's `quantity` (and is rejected
 * with 409 if the slot can't cover it). `FAILED`/`REFUNDED` sales are recorded
 * for the ledger but never touch inventory. The price is snapshotted at sale
 * time so later catalog price changes don't rewrite history.
 *
 * Inventory is read-then-written; `node:sqlite` is single-connection and the
 * API serializes requests, so concurrent oversell is not a concern at this
 * scale. A move to Postgres would wrap this in a transaction with a row lock.
 */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);

  const machineId = reqString(body, "machineId");
  const slotId = optString(body, "slotId");
  const bodyProductId = optString(body, "productId");
  const quantity = optInt(body, "quantity", { min: 1 }) ?? 1;
  const priceOverride = optInt(body, "unitPriceCents", { min: 0 });
  const paymentMethod = optEnum(body, "paymentMethod", PAYMENT_METHODS) ?? "UNKNOWN";
  const status = optEnum(body, "status", TRANSACTION_STATUSES) ?? "COMPLETED";
  const occurredAt = optTimestamp(body, "occurredAt") ?? new Date();

  const [machine] = await db.select().from(machines).where(eq(machines.id, machineId)).limit(1);
  if (!machine) throw notFound("Machine not found");

  // Resolve the slot that sold: by id (preferred), else the machine's slot
  // stocking the given product. The slot ties the sale to inventory so we can
  // decrement it.
  let slot: typeof inventorySlots.$inferSelect | undefined;
  if (slotId) {
    [slot] = await db.select().from(inventorySlots).where(eq(inventorySlots.id, slotId)).limit(1);
    if (!slot) throw notFound("Slot not found");
    if (slot.machineId !== machineId) {
      throw badRequest(`Slot "${slot.code}" does not belong to that machine`);
    }
  } else if (bodyProductId) {
    [slot] = await db
      .select()
      .from(inventorySlots)
      .where(
        and(eq(inventorySlots.machineId, machineId), eq(inventorySlots.productId, bodyProductId)),
      )
      .orderBy(asc(inventorySlots.code))
      .limit(1);
    if (!slot) throw badRequest("That machine has no slot stocking the given product");
  } else {
    throw badRequest(`A sale requires "slotId" or "productId"`);
  }

  // The product sold is whatever the slot holds (a body productId, if given,
  // must agree with it). Price defaults to the product's current unit price.
  const productId = slot.productId;
  if (!productId) throw badRequest(`Slot "${slot.code}" has no product assigned`);
  if (bodyProductId && bodyProductId !== productId) {
    throw badRequest(`Slot "${slot.code}" holds a different product than the one given`);
  }

  let unitPriceCents = priceOverride;
  if (unitPriceCents === undefined) {
    const [product] = await db.select().from(products).where(eq(products.id, productId)).limit(1);
    if (!product) throw badRequest("Slot's product no longer exists; pass unitPriceCents");
    unitPriceCents = product.unitPriceCents;
  }
  const totalCents = lineTotalCents(unitPriceCents, quantity);

  // Only a completed sale moves inventory.
  let updatedSlot = slot;
  if (status === "COMPLETED") {
    if (slot.quantity < quantity) {
      throw conflict(`Slot "${slot.code}" has ${slot.quantity} unit(s); cannot sell ${quantity}`);
    }
    [updatedSlot] = await db
      .update(inventorySlots)
      .set({ quantity: slot.quantity - quantity, updatedAt: occurredAt })
      .where(eq(inventorySlots.id, slot.id))
      .returning();
  }

  const [sale] = await db
    .insert(salesTransactions)
    .values({
      machineId,
      slotId: slot.id,
      productId,
      quantity,
      unitPriceCents,
      totalCents,
      paymentMethod,
      status,
      occurredAt,
    })
    .returning();

  return created({ sale, slot: updatedSlot });
});

/**
 * GET /api/sales — list recorded sales, newest first.
 *
 * Filters: `machineId`, `productId`, `status`, `from`/`to` (ISO or epoch-millis
 * on `occurredAt`), and `limit` (1–500, default 50).
 */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const filters: SQL[] = [];

  const machineId = url.searchParams.get("machineId");
  if (machineId) filters.push(eq(salesTransactions.machineId, machineId));
  const productId = url.searchParams.get("productId");
  if (productId) filters.push(eq(salesTransactions.productId, productId));

  const status = url.searchParams.get("status");
  if (status) {
    if (!TRANSACTION_STATUSES.includes(status as (typeof TRANSACTION_STATUSES)[number])) {
      throw badRequest(`"status" must be one of: ${TRANSACTION_STATUSES.join(", ")}`);
    }
    filters.push(eq(salesTransactions.status, status));
  }

  const from = parseTimeParam(url.searchParams.get("from"), "from");
  if (from) filters.push(gte(salesTransactions.occurredAt, from));
  const to = parseTimeParam(url.searchParams.get("to"), "to");
  if (to) filters.push(lte(salesTransactions.occurredAt, to));

  let limit = DEFAULT_LIMIT;
  const limitParam = url.searchParams.get("limit");
  if (limitParam !== null) {
    const parsed = Number(limitParam);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
      throw badRequest(`"limit" must be an integer between 1 and ${MAX_LIMIT}`);
    }
    limit = parsed;
  }

  const rows = await db
    .select()
    .from(salesTransactions)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(salesTransactions.occurredAt))
    .limit(limit);

  return ok(rows);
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
