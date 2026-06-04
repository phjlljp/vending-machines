import { beforeAll, describe, expect, it } from "vitest";

// Private in-memory DB for this run. Must be set before the client module is
// imported (it reads DATABASE_URL at import time).
process.env.DATABASE_URL = ":memory:";

let productsRoute: typeof import("@/app/api/products/route");
let machinesRoute: typeof import("@/app/api/machines/route");
let slotsRoute: typeof import("@/app/api/inventory-slots/route");
let slotItem: typeof import("@/app/api/inventory-slots/[id]/route");
let salesRoute: typeof import("@/app/api/sales/route");
let analyticsRoute: typeof import("@/app/api/analytics/sales/route");

const jsonReq = (method: string, body?: unknown, search?: string) =>
  new Request(`http://test/api${search ? `?${search}` : ""}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function call(res: Promise<Response> | Response) {
  const r = await res;
  return { status: r.status, body: (await r.json()) as { data?: any; error?: any } };
}

beforeAll(async () => {
  const client = await import("@/db/client");
  const migrate = await import("@/db/migrate");
  migrate.applyMigrations(client.sqlite);

  productsRoute = await import("@/app/api/products/route");
  machinesRoute = await import("@/app/api/machines/route");
  slotsRoute = await import("@/app/api/inventory-slots/route");
  slotItem = await import("@/app/api/inventory-slots/[id]/route");
  salesRoute = await import("@/app/api/sales/route");
  analyticsRoute = await import("@/app/api/analytics/sales/route");
});

describe("sales API: sale → inventory → analytics", () => {
  let machineId: string;
  let colaId: string;
  let chipsId: string;
  let colaSlotId: string;

  beforeAll(async () => {
    const m = await call(
      machinesRoute.POST(jsonReq("POST", { name: "Sales Machine", serialNumber: "SN-SALES-1" })),
    );
    machineId = m.body.data.id;

    const cola = await call(
      productsRoute.POST(
        jsonReq("POST", { sku: "SALE-COLA", name: "Sale Cola", unitPriceCents: 200 }),
      ),
    );
    colaId = cola.body.data.id;
    const chips = await call(
      productsRoute.POST(
        jsonReq("POST", { sku: "SALE-CHIP", name: "Sale Chips", unitPriceCents: 150 }),
      ),
    );
    chipsId = chips.body.data.id;

    const colaSlot = await call(
      slotsRoute.POST(
        jsonReq("POST", { machineId, code: "A1", productId: colaId, capacity: 10, quantity: 5 }),
      ),
    );
    colaSlotId = colaSlot.body.data.id;
    await call(
      slotsRoute.POST(
        jsonReq("POST", { machineId, code: "A2", productId: chipsId, capacity: 10, quantity: 4 }),
      ),
    );
  });

  it("records a sale, decrements the slot, and snapshots the price", async () => {
    const sale = await call(
      salesRoute.POST(
        jsonReq("POST", { machineId, slotId: colaSlotId, quantity: 2, paymentMethod: "CARD" }),
      ),
    );
    expect(sale.status).toBe(201);
    expect(sale.body.data.sale).toMatchObject({
      machineId,
      slotId: colaSlotId,
      productId: colaId,
      quantity: 2,
      unitPriceCents: 200,
      totalCents: 400,
      paymentMethod: "CARD",
      status: "COMPLETED",
    });
    // Inventory decremented 5 → 3.
    expect(sale.body.data.slot.quantity).toBe(3);

    const slot = await call(slotItem.GET(jsonReq("GET"), ctx(colaSlotId)));
    expect(slot.body.data.quantity).toBe(3);
  });

  it("resolves the slot from productId when slotId is omitted", async () => {
    const sale = await call(salesRoute.POST(jsonReq("POST", { machineId, productId: chipsId })));
    expect(sale.status).toBe(201);
    expect(sale.body.data.sale).toMatchObject({ productId: chipsId, quantity: 1, totalCents: 150 });
    expect(sale.body.data.slot.quantity).toBe(3); // 4 → 3
  });

  it("rejects overselling and does not move inventory", async () => {
    const before = await call(slotItem.GET(jsonReq("GET"), ctx(colaSlotId)));
    const qty = before.body.data.quantity;

    const oversell = await call(
      salesRoute.POST(jsonReq("POST", { machineId, slotId: colaSlotId, quantity: qty + 1 })),
    );
    expect(oversell.status).toBe(409);

    const after = await call(slotItem.GET(jsonReq("GET"), ctx(colaSlotId)));
    expect(after.body.data.quantity).toBe(qty); // unchanged
  });

  it("records a FAILED sale without touching inventory", async () => {
    const before = await call(slotItem.GET(jsonReq("GET"), ctx(colaSlotId)));
    const qty = before.body.data.quantity;

    const failed = await call(
      salesRoute.POST(jsonReq("POST", { machineId, slotId: colaSlotId, status: "FAILED" })),
    );
    expect(failed.status).toBe(201);
    expect(failed.body.data.sale.status).toBe("FAILED");

    const after = await call(slotItem.GET(jsonReq("GET"), ctx(colaSlotId)));
    expect(after.body.data.quantity).toBe(qty); // unchanged
  });

  it("rejects a sale with neither slotId nor productId", async () => {
    const bad = await call(salesRoute.POST(jsonReq("POST", { machineId })));
    expect(bad.status).toBe(400);
  });

  it("surfaces the recorded sales in analytics, excluding the failed one", async () => {
    const res = await call(analyticsRoute.GET(jsonReq("GET")));
    expect(res.status).toBe(200);
    const a = res.body.data;

    // Two completed sales: cola x2 (400c) + chips x1 (150c) = 550c, 3 units.
    expect(a.totals.revenueCents).toBe(550);
    expect(a.totals.units).toBe(3);
    expect(a.totals.transactions).toBe(2);
    expect(a.totals.excludedCount).toBe(1); // the FAILED sale

    const colaRow = a.byProduct.find((p: any) => p.productId === colaId);
    expect(colaRow).toMatchObject({ productName: "Sale Cola", units: 2, revenueCents: 400 });

    expect(a.topSellers[0]).toMatchObject({ productId: colaId, units: 2 });

    const machineRow = a.byMachine.find((m: any) => m.machineId === machineId);
    expect(machineRow.machineName).toBe("Sales Machine");
  });

  it("filters analytics by time range", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const res = await call(analyticsRoute.GET(jsonReq("GET", undefined, `from=${future}`)));
    expect(res.body.data.totals.revenueCents).toBe(0);
  });
});
