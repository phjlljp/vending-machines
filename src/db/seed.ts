import { eq } from "drizzle-orm";
import { db } from "./client";
import { MACHINE_STATUSES, type MachineStatus, type TelemetryStatus } from "./enums";
import { runMigrations } from "./migrate";
import {
  inventorySlots,
  locations,
  machines,
  products,
  salesTransactions,
  telemetryEvents,
} from "./schema";

/**
 * Seed a realistic small fleet for local development and demos.
 *
 * Idempotent: clears the fleet tables first, so `npm run db:seed` can be run
 * repeatedly without unique-constraint errors. Deterministic (no randomness)
 * so everyone gets the same fixture data.
 */

const LOCATIONS = [
  { name: "Downtown Office Tower", address: "100 Congress Ave", city: "Austin", region: "TX" },
  { name: "Riverside Tech Campus", address: "500 W 2nd St", city: "Austin", region: "TX" },
  { name: "University Library", address: "21st & Speedway", city: "Austin", region: "TX" },
  { name: "Mercy General Hospital", address: "900 E 30th St", city: "Austin", region: "TX" },
  { name: "Airport Terminal C", address: "3600 Presidential Blvd", city: "Austin", region: "TX" },
];

const PRODUCTS = [
  { sku: "WTR-500", name: "Spring Water 500ml", category: "Drinks", unitPriceCents: 150 },
  { sku: "WTR-SPK", name: "Sparkling Water", category: "Drinks", unitPriceCents: 175 },
  { sku: "COLA-CLA", name: "Classic Cola", category: "Drinks", unitPriceCents: 200 },
  { sku: "COLA-DIET", name: "Diet Cola", category: "Drinks", unitPriceCents: 200 },
  { sku: "ENRG-250", name: "Energy Drink 250ml", category: "Drinks", unitPriceCents: 325 },
  { sku: "CHP-CLA", name: "Classic Chips", category: "Snacks", unitPriceCents: 200 },
  { sku: "PRZ-SLT", name: "Salted Pretzels", category: "Snacks", unitPriceCents: 175 },
  { sku: "GRN-BAR", name: "Granola Bar", category: "Snacks", unitPriceCents: 150 },
  { sku: "TRL-MIX", name: "Trail Mix", category: "Snacks", unitPriceCents: 250 },
  { sku: "CHOC-DRK", name: "Dark Chocolate Bar", category: "Snacks", unitPriceCents: 225 },
];

/** 10 machines spread across the locations, with varied models and statuses. */
const MACHINES = Array.from({ length: 10 }, (_, i) => {
  const n = i + 1;
  const statuses: MachineStatus[] = ["ONLINE", "ONLINE", "ONLINE", "OFFLINE", "MAINTENANCE"];
  return {
    name: `Machine ${String(n).padStart(2, "0")}`,
    model: n % 2 === 0 ? "VV-2026-Pro" : "VV-2026",
    serialNumber: `VV-${String(n).padStart(4, "0")}`,
    status: statuses[i % statuses.length],
    locationIndex: i % LOCATIONS.length,
  };
});

async function clear() {
  // Order matters for FK integrity; sales/telemetry/slots reference machines.
  await db.delete(salesTransactions);
  await db.delete(telemetryEvents);
  await db.delete(inventorySlots);
  await db.delete(machines);
  await db.delete(products);
  await db.delete(locations);
}

async function main() {
  runMigrations();
  await clear();

  const locationRows = await db.insert(locations).values(LOCATIONS).returning();
  const productRows = await db.insert(products).values(PRODUCTS).returning();

  const machineRows = await db
    .insert(machines)
    .values(
      MACHINES.map((m) => ({
        name: m.name,
        model: m.model,
        serialNumber: m.serialNumber,
        status: m.status,
        locationId: locationRows[m.locationIndex].id,
      })),
    )
    .returning();

  // Give each machine 6 slots (A1–A3, B1–B3), cycling through the catalog with
  // deterministic, varied stock levels (including some intentionally low).
  const slotValues = machineRows.flatMap((machine, mi) => {
    const codes = ["A1", "A2", "A3", "B1", "B2", "B3"];
    return codes.map((code, si) => {
      const product = productRows[(mi + si) % productRows.length];
      const capacity = 12;
      // Quantities cycle 0..11 so each machine has a different stock profile.
      const quantity = (mi * 2 + si * 3) % (capacity + 1);
      return { machineId: machine.id, code, productId: product.id, capacity, quantity };
    });
  });
  const slotRows = await db.insert(inventorySlots).values(slotValues).returning();

  // Seed a sales ledger over the last 30 days so analytics has real data to
  // show. These are historical transactions for reporting; they intentionally
  // do not re-derive current slot stock (that is set above and maintained live
  // by the sales API). Deterministic, no randomness.
  const DAY = 24 * 60 * 60 * 1000;
  const SALE_WINDOW_DAYS = 30;
  const PAYMENTS = ["CARD", "CARD", "MOBILE", "CASH"] as const;
  const now2 = Date.now();
  const productById = new Map(productRows.map((p) => [p.id, p]));

  const saleValues: (typeof salesTransactions.$inferInsert)[] = [];
  let seq = 0;
  for (const slot of slotRows) {
    if (!slot.productId) continue;
    const product = productById.get(slot.productId);
    if (!product) continue;
    const count = 2 + (seq % 4); // 2–5 sales per slot
    for (let k = 0; k < count; k++) {
      const daysAgo = (seq * 7 + k * 3) % SALE_WINDOW_DAYS;
      const occurredAt = new Date(now2 - daysAgo * DAY - ((seq + k) % 12) * 60 * 60 * 1000);
      const quantity = 1 + ((seq + k) % 3);
      const mod = (seq + k) % 11;
      const status = mod === 0 ? "FAILED" : mod === 5 ? "REFUNDED" : "COMPLETED";
      saleValues.push({
        machineId: slot.machineId,
        slotId: slot.id,
        productId: product.id,
        quantity,
        unitPriceCents: product.unitPriceCents,
        totalCents: product.unitPriceCents * quantity,
        paymentMethod: PAYMENTS[(seq + k) % PAYMENTS.length],
        status,
        occurredAt,
      });
      seq++;
    }
  }
  await db.insert(salesTransactions).values(saleValues);

  // Seed telemetry so the fleet shows a realistic spread of derived health:
  // most machines reported recently (ONLINE/ERROR), one went silent long ago
  // (derives OFFLINE via the staleness rule), and one has never reported
  // (stays UNKNOWN). Deterministic offsets, no randomness.
  const now = Date.now();
  const MIN = 60_000;
  const telemetryPlan: { reportedStatus: TelemetryStatus; minutesAgo: number }[] = [
    { reportedStatus: "ONLINE", minutesAgo: 1 },
    { reportedStatus: "ONLINE", minutesAgo: 2 },
    { reportedStatus: "ONLINE", minutesAgo: 3 },
    { reportedStatus: "ERROR", minutesAgo: 4 },
    { reportedStatus: "ONLINE", minutesAgo: 2 },
    { reportedStatus: "ERROR", minutesAgo: 6 },
    { reportedStatus: "ONLINE", minutesAgo: 1 },
    { reportedStatus: "OFFLINE", minutesAgo: 60 }, // stale → derives OFFLINE
    { reportedStatus: "ONLINE", minutesAgo: 5 },
    // 10th machine intentionally has no telemetry → health UNKNOWN.
  ];

  let telemetryCount = 0;
  for (let i = 0; i < telemetryPlan.length; i++) {
    const machine = machineRows[i];
    const { reportedStatus, minutesAgo } = telemetryPlan[i];
    const reportedAt = new Date(now - minutesAgo * MIN);
    await db.insert(telemetryEvents).values({
      machineId: machine.id,
      status: reportedStatus,
      errorCode: reportedStatus === "ERROR" ? "E_SENSOR" : null,
      message: reportedStatus === "ERROR" ? "Temperature sensor fault" : null,
      reportedAt,
    });
    await db
      .update(machines)
      .set({ lastSeenAt: reportedAt, lastReportedStatus: reportedStatus })
      .where(eq(machines.id, machine.id));
    telemetryCount++;
  }

  console.log(
    `Seeded: ${locationRows.length} locations, ${productRows.length} products, ` +
      `${machineRows.length} machines, ${slotValues.length} inventory slots, ` +
      `${saleValues.length} sales, ` +
      `${telemetryCount} telemetry reports (statuses: ${MACHINE_STATUSES.join("/")}).`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
