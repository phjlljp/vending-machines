import { beforeAll, describe, expect, it } from "vitest";

// Private in-memory database for this test run. Must be set before the client
// module is imported, since it reads DATABASE_URL at import time.
process.env.DATABASE_URL = ":memory:";

import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  buildAlert,
  buildAlerts,
  buildRestockList,
  effectiveThreshold,
  type ThresholdProduct,
  type ThresholdSlot,
} from "@/lib/restock";

// ---------------------------------------------------------------------------
// Pure threshold / alert / restock logic
// ---------------------------------------------------------------------------

const product = (over: Partial<ThresholdProduct> = {}): ThresholdProduct => ({
  id: "p1",
  sku: "SKU-1",
  name: "Cola",
  lowStockThreshold: null,
  ...over,
});

const slot = (over: Partial<ThresholdSlot> = {}): ThresholdSlot => ({
  id: "s1",
  machineId: "m1",
  code: "A1",
  productId: "p1",
  capacity: 10,
  quantity: 5,
  lowStockThreshold: null,
  ...over,
});

describe("effectiveThreshold (resolution order)", () => {
  it("falls back to the fleet-wide default when nothing is set", () => {
    expect(effectiveThreshold(slot(), product())).toBe(DEFAULT_LOW_STOCK_THRESHOLD);
  });

  it("uses the product default over the fleet default", () => {
    expect(effectiveThreshold(slot(), product({ lowStockThreshold: 6 }))).toBe(6);
  });

  it("uses the slot override over the product default", () => {
    expect(
      effectiveThreshold(slot({ lowStockThreshold: 8 }), product({ lowStockThreshold: 6 })),
    ).toBe(8);
  });

  it("treats a zero override as a real threshold (not 'unset')", () => {
    expect(effectiveThreshold(slot({ lowStockThreshold: 0 }), product({ lowStockThreshold: 6 }))).toBe(
      0,
    );
  });

  it("honours an explicit fallback argument", () => {
    expect(effectiveThreshold(slot(), product(), 1)).toBe(1);
  });
});

describe("buildAlert (single slot)", () => {
  it("alerts at the threshold boundary (quantity <= threshold)", () => {
    expect(buildAlert(slot({ quantity: 3 }), product())).not.toBeNull(); // 3 <= 3
    expect(buildAlert(slot({ quantity: 4 }), product())).toBeNull(); // 4 > 3
  });

  it("marks an empty slot as OUT and a low-but-stocked slot as LOW", () => {
    expect(buildAlert(slot({ quantity: 0 }), product())?.severity).toBe("OUT");
    expect(buildAlert(slot({ quantity: 2 }), product())?.severity).toBe("LOW");
  });

  it("never alerts on an empty (no product) slot", () => {
    expect(buildAlert(slot({ productId: null, quantity: 0 }), null)).toBeNull();
  });

  it("computes refill quantity up to capacity", () => {
    const alert = buildAlert(slot({ quantity: 1, capacity: 10 }), product());
    expect(alert?.refillQty).toBe(9);
  });

  it("respects a per-slot override even when product default would not alert", () => {
    // product default 3 → quantity 5 would NOT alert; slot override 6 → it does.
    expect(buildAlert(slot({ quantity: 5, lowStockThreshold: 6 }), product())).not.toBeNull();
  });
});

describe("buildAlerts (fleet) ordering", () => {
  it("returns OUT alerts before LOW alerts", () => {
    const products = new Map([[product().id, product()]]);
    const slots: ThresholdSlot[] = [
      slot({ id: "low", code: "B1", quantity: 2 }),
      slot({ id: "out", code: "A1", quantity: 0 }),
    ];
    const alerts = buildAlerts(slots, products);
    expect(alerts.map((a) => a.severity)).toEqual(["OUT", "LOW"]);
  });
});

describe("buildRestockList (grouping by location)", () => {
  const products = [
    product({ id: "p1", sku: "COLA", name: "Cola", lowStockThreshold: null }),
    product({ id: "p2", sku: "WTR", name: "Water", lowStockThreshold: 5 }),
  ];
  const locations = [
    { id: "locA", name: "Office Tower" },
    { id: "locB", name: "Airport" },
  ];
  const machines = [
    { id: "m1", name: "Machine 01", serialNumber: "VV-0001", locationId: "locA" },
    { id: "m2", name: "Machine 02", serialNumber: "VV-0002", locationId: "locA" },
    { id: "m3", name: "Machine 03", serialNumber: "VV-0003", locationId: "locB" },
    { id: "m4", name: "Machine 04", serialNumber: "VV-0004", locationId: null },
  ];
  const slots: ThresholdSlot[] = [
    // m1 (locA): one OUT (cola), one fine
    slot({ id: "m1a1", machineId: "m1", code: "A1", productId: "p1", quantity: 0, capacity: 10 }),
    slot({ id: "m1a2", machineId: "m1", code: "A2", productId: "p1", quantity: 9, capacity: 10 }),
    // m2 (locA): one LOW via product threshold 5 (water at 4)
    slot({ id: "m2a1", machineId: "m2", code: "A1", productId: "p2", quantity: 4, capacity: 12 }),
    // m3 (locB): empty slot (no product) → never appears
    slot({ id: "m3a1", machineId: "m3", code: "A1", productId: null, quantity: 0, capacity: 10 }),
    // m4 (no location): LOW cola
    slot({ id: "m4a1", machineId: "m4", code: "A1", productId: "p1", quantity: 1, capacity: 6 }),
  ];

  it("groups machines needing restock by location with correct totals", () => {
    const list = buildRestockList({ machines, slots, products, locations });

    // m1, m2, m4 need restock; m3 does not (empty slot is not 'low').
    expect(list.totalMachines).toBe(3);
    expect(list.totalItems).toBe(3);
    expect(list.outCount).toBe(1); // only m1 A1 is OUT

    // Office Tower (locA) has machines needing restock; Airport (locB) does not
    // (its only slot is empty), so groups are Office Tower then the null group.
    expect(list.groups.map((g) => g.locationName)).toEqual(["Office Tower", null]);

    const office = list.groups.find((g) => g.locationId === "locA")!;
    expect(office.machineCount).toBe(2);
    // refill: m1 A1 cola 0→10 = 10; m2 A1 water 4→12 = 8 → total 18
    expect(office.totalRefillUnits).toBe(18);
    expect(office.outCount).toBe(1);
  });

  it("excludes locations with no machines needing restock", () => {
    const list = buildRestockList({ machines, slots, products, locations });
    expect(list.groups.some((g) => g.locationId === "locB")).toBe(false);
  });

  it("places machines with no location in a null group", () => {
    const list = buildRestockList({ machines, slots, products, locations });
    const unassigned = list.groups.find((g) => g.locationId === null)!;
    expect(unassigned.machines.map((m) => m.machineId)).toEqual(["m4"]);
    expect(unassigned.totalRefillUnits).toBe(5); // 1 → 6
  });

  it("scopes alerts when the fleet-wide fallback is overridden", () => {
    // Raise the fallback to 9 → m1 A2 (cola at 9) now also alerts.
    const list = buildRestockList({ machines, slots, products, locations }, 9);
    const office = list.groups.find((g) => g.locationId === "locA")!;
    const m1 = office.machines.find((m) => m.machineId === "m1")!;
    expect(m1.items.map((i) => i.slotCode).sort()).toEqual(["A1", "A2"]);
  });
});

// ---------------------------------------------------------------------------
// Route-level coverage for /api/alerts and /api/restock-list
// ---------------------------------------------------------------------------

let machinesRoute: typeof import("@/app/api/machines/route");
let slotsRoute: typeof import("@/app/api/inventory-slots/route");
let productsRoute: typeof import("@/app/api/products/route");
let locationsRoute: typeof import("@/app/api/locations/route");
let alertsRoute: typeof import("@/app/api/alerts/route");
let restockRoute: typeof import("@/app/api/restock-list/route");
let telemetryRoute: typeof import("@/app/api/machines/[id]/telemetry/route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const jsonReq = (method: string, body?: unknown, search?: string) =>
  new Request(`http://test/api${search ? `?${search}` : ""}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

async function call(res: Promise<Response> | Response) {
  const r = await res;
  return { status: r.status, body: (await r.json()) as { data?: any; error?: any } };
}

describe("alerts + restock-list API", () => {
  let locationId: string;
  let machineId: string;
  let productId: string;

  beforeAll(async () => {
    const client = await import("@/db/client");
    const migrate = await import("@/db/migrate");
    migrate.applyMigrations(client.sqlite);

    machinesRoute = await import("@/app/api/machines/route");
    slotsRoute = await import("@/app/api/inventory-slots/route");
    productsRoute = await import("@/app/api/products/route");
    locationsRoute = await import("@/app/api/locations/route");
    alertsRoute = await import("@/app/api/alerts/route");
    restockRoute = await import("@/app/api/restock-list/route");
    telemetryRoute = await import("@/app/api/machines/[id]/telemetry/route");

    const loc = await call(
      locationsRoute.POST(jsonReq("POST", { name: "Restock Site", region: "TX" })),
    );
    locationId = loc.body.data.id;

    const m = await call(
      machinesRoute.POST(
        jsonReq("POST", { name: "Restock Machine", serialNumber: "SN-RS-1", locationId }),
      ),
    );
    machineId = m.body.data.id;

    // Product with a default threshold of 5.
    const p = await call(
      productsRoute.POST(
        jsonReq("POST", {
          sku: "RS-COLA",
          name: "Restock Cola",
          unitPriceCents: 200,
          lowStockThreshold: 5,
        }),
      ),
    );
    productId = p.body.data.id;
    expect(p.body.data.lowStockThreshold).toBe(5);

    // A1: empty (OUT). A2: at product threshold (5 <= 5 → LOW). A3: above (fine).
    await call(
      slotsRoute.POST(
        jsonReq("POST", { machineId, code: "A1", productId, capacity: 10, quantity: 0 }),
      ),
    );
    await call(
      slotsRoute.POST(
        jsonReq("POST", { machineId, code: "A2", productId, capacity: 10, quantity: 5 }),
      ),
    );
    // A3 carries a slot override of 1 → quantity 5 is above it, so NOT low.
    await call(
      slotsRoute.POST(
        jsonReq("POST", {
          machineId,
          code: "A3",
          productId,
          capacity: 10,
          quantity: 5,
          lowStockThreshold: 1,
        }),
      ),
    );
  });

  it("surfaces alerts with severity + a summary", async () => {
    const res = await call(alertsRoute.GET(jsonReq("GET")));
    expect(res.status).toBe(200);
    const ours = res.body.data.alerts.filter((a: any) => a.machineId === machineId);
    expect(ours).toHaveLength(2); // A1 OUT, A2 LOW; A3 excluded by its override
    const a1 = ours.find((a: any) => a.slotCode === "A1");
    expect(a1.severity).toBe("OUT");
    expect(a1.refillQty).toBe(10);
    expect(a1.locationId).toBe(locationId);
    expect(ours.find((a: any) => a.slotCode === "A2").severity).toBe("LOW");
  });

  it("filters alerts by severity", async () => {
    const res = await call(alertsRoute.GET(jsonReq("GET", undefined, "severity=OUT")));
    const ours = res.body.data.alerts.filter((a: any) => a.machineId === machineId);
    expect(ours).toHaveLength(1);
    expect(ours[0].slotCode).toBe("A1");
  });

  it("rejects a bad severity filter", async () => {
    const res = await call(alertsRoute.GET(jsonReq("GET", undefined, "severity=NOPE")));
    expect(res.status).toBe(400);
  });

  it("builds a restock list grouped by location", async () => {
    const res = await call(restockRoute.GET(jsonReq("GET", undefined, `locationId=${locationId}`)));
    expect(res.status).toBe(200);
    const group = res.body.data.groups.find((g: any) => g.locationId === locationId);
    expect(group).toBeTruthy();
    const machine = group.machines.find((m: any) => m.machineId === machineId);
    expect(machine.items.map((i: any) => i.slotCode).sort()).toEqual(["A1", "A2"]);
    // refill: A1 0→10 = 10, A2 5→10 = 5 → 15
    expect(machine.totalRefillUnits).toBe(15);
    expect(machine.outCount).toBe(1);
  });

  it("turns a below-threshold telemetry report into an alert + restock entry", async () => {
    // Acceptance path: a machine reports stock below threshold via telemetry,
    // and the system surfaces the alert and a restock line for it.
    const m = await call(
      machinesRoute.POST(jsonReq("POST", { name: "Telemetry Restock", serialNumber: "SN-TR-1" })),
    );
    const tmId = m.body.data.id;
    await call(
      slotsRoute.POST(
        jsonReq("POST", { machineId: tmId, code: "B1", productId, capacity: 10, quantity: 10 }),
      ),
    );

    // Fully stocked → no alert for this machine yet.
    const before = await call(alertsRoute.GET(jsonReq("GET", undefined, `machineId=${tmId}`)));
    expect(before.body.data.alerts).toHaveLength(0);

    // Device reports the slot has drained to 2 (product threshold is 5 → LOW).
    const report = await call(
      telemetryRoute.POST(
        jsonReq("POST", {
          status: "ONLINE",
          reportedAt: new Date(Date.now() - 1000).toISOString(),
          stock: [{ code: "B1", quantity: 2 }],
        }),
        ctx(tmId),
      ),
    );
    expect(report.status).toBe(201);

    const alerts = await call(alertsRoute.GET(jsonReq("GET", undefined, `machineId=${tmId}`)));
    expect(alerts.body.data.alerts).toHaveLength(1);
    expect(alerts.body.data.alerts[0]).toMatchObject({ slotCode: "B1", severity: "LOW", refillQty: 8 });

    const restock = await call(restockRoute.GET(jsonReq("GET", undefined, `machineId=${tmId}`)));
    const machine = restock.body.data.groups
      .flatMap((g: any) => g.machines)
      .find((mm: any) => mm.machineId === tmId);
    expect(machine.items.map((i: any) => i.slotCode)).toEqual(["B1"]);
    expect(machine.totalRefillUnits).toBe(8);
  });

  it("honours a threshold override on the restock list", async () => {
    // Raise fallback to 9, but A3 keeps its slot override of 1 (still fine);
    // A2/A1 already alert. Product default 5 unaffected. Confirm A3 stays out.
    const res = await call(
      restockRoute.GET(jsonReq("GET", undefined, `machineId=${machineId}&threshold=9`)),
    );
    const machine = res.body.data.groups
      .flatMap((g: any) => g.machines)
      .find((m: any) => m.machineId === machineId);
    expect(machine.items.some((i: any) => i.slotCode === "A3")).toBe(false);
  });
});
