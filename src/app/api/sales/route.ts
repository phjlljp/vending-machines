import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { inventorySlots, machines, products, salesTransactions } from "@/db/schema";
import { PAYMENT_METHODS, TRANSACTION_STATUSES } from "@/db/enums";
import {
  badGateway,
  badRequest,
  conflict,
  created,
  handle,
  notFound,
  ok,
  paymentRequired,
  readJson,
} from "@/lib/api";
import { lineTotalCents } from "@/lib/money";
import { getPaymentProvider, PaymentProviderError } from "@/lib/payments";
import { optEnum, optInt, optString, optTimestamp, reqString } from "@/lib/validate";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

// Single-currency for now; vending sales are USD. Promoting this to a per-sale
// or per-location field is an additive change behind the payment interface.
const CURRENCY = "USD";

// Cashless methods route through the payment provider; cash/unknown do not.
const CASHLESS_METHODS = ["CARD", "MOBILE"] as const;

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
 *   occurredAt?,                       // ISO string or epoch-millis
 *   payment?: { idempotencyKey?, simulate? }  // cashless-payment options
 * }
 *
 * A `COMPLETED` sale decrements the resolved slot's `quantity` (and is rejected
 * with 409 if the slot can't cover it). `FAILED`/`REFUNDED` sales are recorded
 * for the ledger but never touch inventory. The price is snapshotted at sale
 * time so later catalog price changes don't rewrite history.
 *
 * Cashless completions (`paymentMethod` CARD/MOBILE, `status` COMPLETED, nonzero
 * total) are charged through the configured payment provider behind
 * `lib/payments`: inventory is checked, the amount is authorized then captured,
 * and only then is the slot decremented and the sale recorded `COMPLETED` with
 * the provider name + reference. A decline records a `FAILED` ledger row and
 * returns 402; a provider/gateway failure records `FAILED` and returns 502. Cash
 * / unknown sales skip the provider entirely.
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

  // Cashless-payment options. `idempotencyKey` makes a retried charge safe;
  // `simulate` is a sandbox-only hook (see lib/payments/stub.ts).
  const paymentOpts =
    body.payment && typeof body.payment === "object" && !Array.isArray(body.payment)
      ? (body.payment as Record<string, unknown>)
      : {};
  const idempotencyKey = optString(paymentOpts, "idempotencyKey") ?? randomUUID();
  const simulate = optString(paymentOpts, "simulate");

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

  // Records a sale row. Pulled out so the happy path and the recorded-decline
  // path share one insert.
  const insertSale = async (overrides: {
    status: (typeof TRANSACTION_STATUSES)[number];
    paymentProvider?: string | null;
    paymentRef?: string | null;
  }) => {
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
        status: overrides.status,
        paymentProvider: overrides.paymentProvider ?? null,
        paymentRef: overrides.paymentRef ?? null,
        occurredAt,
      })
      .returning();
    return sale;
  };

  const decrementSlot = () =>
    db
      .update(inventorySlots)
      .set({ quantity: slot.quantity - quantity, updatedAt: occurredAt })
      .where(eq(inventorySlots.id, slot.id))
      .returning()
      .then(([row]) => row);

  // A completed sale needs stock; reject before charging so a sure-to-fail vend
  // never touches the payment provider.
  if (status === "COMPLETED" && slot.quantity < quantity) {
    throw conflict(`Slot "${slot.code}" has ${slot.quantity} unit(s); cannot sell ${quantity}`);
  }

  // Cashless completions of a nonzero amount are charged through the provider;
  // everything else (cash/unknown, non-completions, free vends) is a plain
  // ledger write.
  const charge =
    status === "COMPLETED" &&
    CASHLESS_METHODS.includes(paymentMethod as (typeof CASHLESS_METHODS)[number]) &&
    totalCents > 0;

  if (charge) {
    const provider = getPaymentProvider();
    const metadata: Record<string, string> = { machineId, slotId: slot.id, productId };
    if (simulate) metadata.simulate = simulate;

    let reference: string;
    try {
      const auth = await provider.authorize({
        amountCents: totalCents,
        currency: CURRENCY,
        idempotencyKey,
        metadata,
      });
      if (auth.outcome !== "APPROVED" || !auth.reference) {
        // Declined: record a FAILED ledger row (no inventory change) and 402.
        const sale = await insertSale({ status: "FAILED", paymentProvider: auth.provider });
        throw paymentRequired(auth.message ?? "Payment declined", { sale });
      }
      reference = auth.reference;

      const capture = await provider.capture({
        reference,
        amountCents: totalCents,
        idempotencyKey,
      });
      if (capture.outcome !== "APPROVED") {
        await provider.void({ reference, idempotencyKey }).catch(() => {});
        const sale = await insertSale({ status: "FAILED", paymentProvider: capture.provider });
        throw badGateway(capture.message ?? "Payment capture failed", { sale });
      }
    } catch (e) {
      if (e instanceof PaymentProviderError) {
        // Gateway/transport failure (not a clean decline): record FAILED, 502.
        const sale = await insertSale({ status: "FAILED", paymentProvider: e.provider });
        throw badGateway(`Payment provider error: ${e.message}`, { sale });
      }
      throw e;
    }

    const updatedSlot = await decrementSlot();
    const sale = await insertSale({
      status: "COMPLETED",
      paymentProvider: provider.name,
      paymentRef: reference,
    });
    return created({ sale, slot: updatedSlot });
  }

  // No-provider path: cash/unknown, non-completions, or free vends.
  let updatedSlot = slot;
  if (status === "COMPLETED") {
    updatedSlot = await decrementSlot();
  }
  const sale = await insertSale({ status });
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
