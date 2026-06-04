import { db } from "@/db/client";
import { inventorySlots, locations, machines, products } from "@/db/schema";

/**
 * Load the whole fleet (machines, slots, products, locations) for in-process
 * derivations like low-stock alerts and restock lists (see lib/restock.ts).
 *
 * The fleet is small (tens of machines), so a few full-table reads are cheaper
 * and simpler than threshold-aware SQL — and the threshold resolution (slot →
 * product → fleet default) is pure logic we want to keep out of the query.
 */
export async function loadFleet() {
  const [machineRows, slotRows, productRows, locationRows] = await Promise.all([
    db.select().from(machines),
    db.select().from(inventorySlots),
    db.select().from(products),
    db.select().from(locations),
  ]);
  return {
    machines: machineRows,
    slots: slotRows,
    products: productRows,
    locations: locationRows,
  };
}
