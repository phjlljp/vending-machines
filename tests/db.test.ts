import { beforeAll, describe, expect, it } from "vitest";

// Use a private in-memory database for this test run. Must be set before the
// client module is imported, since it reads DATABASE_URL at import time.
process.env.DATABASE_URL = ":memory:";

describe("data model (drizzle + node:sqlite)", () => {
  let db: typeof import("@/db/client").db;
  let schema: typeof import("@/db/schema");

  beforeAll(async () => {
    const client = await import("@/db/client");
    const migrate = await import("@/db/migrate");
    schema = await import("@/db/schema");
    db = client.db;
    migrate.applyMigrations(client.sqlite);
  });

  it("creates a machine with inventory and reads it back", async () => {
    const [product] = await db
      .insert(schema.products)
      .values({ sku: "TST-1", name: "Test Soda", unitPriceCents: 175 })
      .returning();

    const [machine] = await db
      .insert(schema.machines)
      .values({ name: "Test Machine", serialNumber: "TST-MACHINE-1", status: "ONLINE" })
      .returning();

    await db
      .insert(schema.inventorySlots)
      .values({ machineId: machine.id, code: "A1", productId: product.id, quantity: 5 });

    const machines = await db.select().from(schema.machines);
    expect(machines).toHaveLength(1);
    expect(machines[0].serialNumber).toBe("TST-MACHINE-1");
    expect(machines[0].createdAt).toBeInstanceOf(Date);

    const slots = await db.select().from(schema.inventorySlots);
    expect(slots).toHaveLength(1);
    expect(slots[0].quantity).toBe(5);
    expect(slots[0].productId).toBe(product.id);
  });
});
