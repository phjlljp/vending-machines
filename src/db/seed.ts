import { db } from "./client";
import { runMigrations } from "./migrate";
import { inventorySlots, locations, machines, products } from "./schema";

/** Insert a small sample fleet for local development. */
async function main() {
  runMigrations();

  const [location] = await db
    .insert(locations)
    .values({ name: "Downtown Office Tower", city: "Austin", region: "TX" })
    .returning();

  const inserted = await db
    .insert(products)
    .values([
      { sku: "WTR-500", name: "Spring Water 500ml", category: "Drinks", unitPriceCents: 150 },
      { sku: "CHP-CLA", name: "Classic Chips", category: "Snacks", unitPriceCents: 200 },
    ])
    .returning();

  const [machine] = await db
    .insert(machines)
    .values({
      name: "Lobby Machine 1",
      model: "VV-2026",
      serialNumber: "VV-0001",
      status: "ONLINE",
      locationId: location.id,
    })
    .returning();

  await db.insert(inventorySlots).values([
    { machineId: machine.id, code: "A1", productId: inserted[0].id, capacity: 12, quantity: 8 },
    { machineId: machine.id, code: "A2", productId: inserted[1].id, capacity: 10, quantity: 3 },
  ]);

  console.log("Seeded: 1 location, 2 products, 1 machine, 2 slots.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
