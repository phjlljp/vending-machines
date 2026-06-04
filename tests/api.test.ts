import { beforeAll, describe, expect, it } from "vitest";

// Private in-memory database for this test run. Must be set before the client
// module is imported, since it reads DATABASE_URL at import time.
process.env.DATABASE_URL = ":memory:";

// Route modules are imported in beforeAll (after migrations) so they share the
// same in-memory connection singleton.
let locationsRoute: typeof import("@/app/api/locations/route");
let locationItem: typeof import("@/app/api/locations/[id]/route");
let productsRoute: typeof import("@/app/api/products/route");
let productItem: typeof import("@/app/api/products/[id]/route");
let machinesRoute: typeof import("@/app/api/machines/route");
let machineItem: typeof import("@/app/api/machines/[id]/route");
let slotsRoute: typeof import("@/app/api/inventory-slots/route");
let slotItem: typeof import("@/app/api/inventory-slots/[id]/route");

const jsonReq = (method: string, body?: unknown, search?: string) =>
  new Request(`http://test/api${search ? `?${search}` : ""}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Call a handler and return { status, body }. */
async function call(res: Promise<Response> | Response) {
  const r = await res;
  return { status: r.status, body: (await r.json()) as { data?: any; error?: any } };
}

beforeAll(async () => {
  const client = await import("@/db/client");
  const migrate = await import("@/db/migrate");
  migrate.applyMigrations(client.sqlite);

  locationsRoute = await import("@/app/api/locations/route");
  locationItem = await import("@/app/api/locations/[id]/route");
  productsRoute = await import("@/app/api/products/route");
  productItem = await import("@/app/api/products/[id]/route");
  machinesRoute = await import("@/app/api/machines/route");
  machineItem = await import("@/app/api/machines/[id]/route");
  slotsRoute = await import("@/app/api/inventory-slots/route");
  slotItem = await import("@/app/api/inventory-slots/[id]/route");
});

describe("locations API", () => {
  it("creates, reads, lists, filters, and updates", async () => {
    const create = await call(
      locationsRoute.POST(jsonReq("POST", { name: "HQ Tower", city: "Austin", region: "TX" })),
    );
    expect(create.status).toBe(201);
    const id = create.body.data.id;
    expect(id).toBeTruthy();

    const read = await call(locationItem.GET(jsonReq("GET"), ctx(id)));
    expect(read.status).toBe(200);
    expect(read.body.data.name).toBe("HQ Tower");
    expect(read.body.data.machines).toEqual([]);

    const list = await call(locationsRoute.GET(jsonReq("GET")));
    expect(list.body.data.length).toBeGreaterThanOrEqual(1);

    const filtered = await call(locationsRoute.GET(jsonReq("GET", undefined, "region=TX")));
    expect(filtered.body.data.every((l: any) => l.region === "TX")).toBe(true);

    const update = await call(locationItem.PATCH(jsonReq("PATCH", { city: "Dallas" }), ctx(id)));
    expect(update.status).toBe(200);
    expect(update.body.data.city).toBe("Dallas");
  });

  it("rejects a missing name and unknown id", async () => {
    const bad = await call(locationsRoute.POST(jsonReq("POST", { city: "Austin" })));
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/name/);

    const missing = await call(locationItem.GET(jsonReq("GET"), ctx("does-not-exist")));
    expect(missing.status).toBe(404);
  });
});

describe("products API", () => {
  it("creates, lists by category, and updates price", async () => {
    const create = await call(
      productsRoute.POST(
        jsonReq("POST", {
          sku: "T-COLA",
          name: "Test Cola",
          category: "Drinks",
          unitPriceCents: 200,
        }),
      ),
    );
    expect(create.status).toBe(201);
    const id = create.body.data.id;

    const byCategory = await call(productsRoute.GET(jsonReq("GET", undefined, "category=Drinks")));
    expect(byCategory.body.data.some((p: any) => p.id === id)).toBe(true);

    const update = await call(
      productItem.PATCH(jsonReq("PATCH", { unitPriceCents: 250 }), ctx(id)),
    );
    expect(update.body.data.unitPriceCents).toBe(250);
  });

  it("rejects a negative price and duplicate sku", async () => {
    const neg = await call(
      productsRoute.POST(jsonReq("POST", { sku: "T-NEG", name: "Bad", unitPriceCents: -5 })),
    );
    expect(neg.status).toBe(400);

    await call(
      productsRoute.POST(jsonReq("POST", { sku: "DUP-1", name: "First", unitPriceCents: 100 })),
    );
    const dup = await call(
      productsRoute.POST(jsonReq("POST", { sku: "DUP-1", name: "Second", unitPriceCents: 100 })),
    );
    expect(dup.status).toBe(409);
  });
});

describe("machines API", () => {
  let locationId: string;

  beforeAll(async () => {
    const loc = await call(
      locationsRoute.POST(jsonReq("POST", { name: "Machine Test Site", region: "CA" })),
    );
    locationId = loc.body.data.id;
  });

  it("creates, reads with slots, lists, and filters by status/location", async () => {
    const create = await call(
      machinesRoute.POST(
        jsonReq("POST", { name: "Lobby A", serialNumber: "SN-A-1", status: "ONLINE", locationId }),
      ),
    );
    expect(create.status).toBe(201);
    const id = create.body.data.id;
    expect(create.body.data.status).toBe("ONLINE");

    const read = await call(machineItem.GET(jsonReq("GET"), ctx(id)));
    expect(read.body.data.slots).toEqual([]);

    const byStatus = await call(machinesRoute.GET(jsonReq("GET", undefined, "status=ONLINE")));
    expect(byStatus.body.data.every((m: any) => m.status === "ONLINE")).toBe(true);

    const byLocation = await call(
      machinesRoute.GET(jsonReq("GET", undefined, `locationId=${locationId}`)),
    );
    expect(byLocation.body.data.some((m: any) => m.id === id)).toBe(true);

    const update = await call(
      machineItem.PATCH(jsonReq("PATCH", { status: "MAINTENANCE" }), ctx(id)),
    );
    expect(update.body.data.status).toBe("MAINTENANCE");
  });

  it("rejects an invalid status and duplicate serial number", async () => {
    const badStatus = await call(
      machinesRoute.POST(jsonReq("POST", { name: "X", serialNumber: "SN-X", status: "FLYING" })),
    );
    expect(badStatus.status).toBe(400);

    await call(machinesRoute.POST(jsonReq("POST", { name: "Dup1", serialNumber: "SN-DUP" })));
    const dup = await call(
      machinesRoute.POST(jsonReq("POST", { name: "Dup2", serialNumber: "SN-DUP" })),
    );
    expect(dup.status).toBe(409);
  });

  it("rejects a bad status filter on list", async () => {
    const res = await call(machinesRoute.GET(jsonReq("GET", undefined, "status=NOPE")));
    expect(res.status).toBe(400);
  });
});

describe("inventory-slots API", () => {
  let machineId: string;
  let productId: string;

  beforeAll(async () => {
    const m = await call(
      machinesRoute.POST(jsonReq("POST", { name: "Slot Test Machine", serialNumber: "SN-SLOT-1" })),
    );
    machineId = m.body.data.id;
    const p = await call(
      productsRoute.POST(
        jsonReq("POST", { sku: "SLOT-P", name: "Slot Product", unitPriceCents: 100 }),
      ),
    );
    productId = p.body.data.id;
  });

  it("creates a slot, filters by machine, restocks, and surfaces low stock", async () => {
    const create = await call(
      slotsRoute.POST(
        jsonReq("POST", { machineId, code: "A1", productId, capacity: 10, quantity: 1 }),
      ),
    );
    expect(create.status).toBe(201);
    const id = create.body.data.id;

    const byMachine = await call(
      slotsRoute.GET(jsonReq("GET", undefined, `machineId=${machineId}`)),
    );
    expect(byMachine.body.data).toHaveLength(1);

    const lowStock = await call(slotsRoute.GET(jsonReq("GET", undefined, "lowStock=true")));
    expect(lowStock.body.data.some((s: any) => s.id === id)).toBe(true);

    const restock = await call(slotItem.PATCH(jsonReq("PATCH", { quantity: 9 }), ctx(id)));
    expect(restock.body.data.quantity).toBe(9);

    // Machine read now embeds the slot.
    const machine = await call(machineItem.GET(jsonReq("GET"), ctx(machineId)));
    expect(machine.body.data.slots).toHaveLength(1);
  });

  it("rejects quantity over capacity", async () => {
    const res = await call(
      slotsRoute.POST(jsonReq("POST", { machineId, code: "B1", capacity: 5, quantity: 99 })),
    );
    expect(res.status).toBe(400);
  });

  it("rejects a slot for an unknown machine (FK)", async () => {
    const res = await call(
      slotsRoute.POST(jsonReq("POST", { machineId: "no-such-machine", code: "Z9" })),
    );
    expect(res.status).toBe(400);
  });
});
