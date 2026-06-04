import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Vending Ventures — core data model (v1, milestone M0).
//
// Drizzle is the authoring layer: this schema is the single source of truth.
// `npm run db:generate` (drizzle-kit) emits versioned SQL migrations from it.
// Money is stored as integer cents to avoid floating-point bugs.
// Status/category fields are TEXT with documented allowed values (SQLite has no
// native enums); these promote cleanly to Postgres enums when we move to prod.

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => randomUUID());

const createdAt = () =>
  integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`);

const updatedAt = () =>
  integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`);

/** A site where one or more machines are placed. */
export const locations = sqliteTable("locations", {
  id: id(),
  name: text("name").notNull(),
  address: text("address"),
  city: text("city"),
  region: text("region"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A physical vending machine in the fleet. */
export const machines = sqliteTable(
  "machines",
  {
    id: id(),
    name: text("name").notNull(),
    model: text("model"),
    serialNumber: text("serial_number").notNull(),
    // Operator-managed lifecycle status.
    // Allowed: "ONLINE" | "OFFLINE" | "MAINTENANCE" | "DECOMMISSIONED"
    status: text("status").notNull().default("OFFLINE"),
    locationId: text("location_id").references(() => locations.id, { onDelete: "set null" }),
    // Telemetry-derived health fields, updated on each telemetry report.
    // `lastSeenAt` is the timestamp of the most recent telemetry; `null` means
    // the machine has never reported. `lastReportedStatus` is the device's raw
    // self-reported health from that report. The *derived* health surfaced by
    // the API combines these with a staleness rule (see lib/health.ts).
    lastSeenAt: integer("last_seen_at", { mode: "timestamp" }),
    // Allowed: "ONLINE" | "OFFLINE" | "ERROR" (TELEMETRY_STATUSES)
    lastReportedStatus: text("last_reported_status"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("machines_serial_number_unique").on(t.serialNumber),
    index("machines_location_id_idx").on(t.locationId),
    index("machines_status_idx").on(t.status),
    index("machines_last_seen_at_idx").on(t.lastSeenAt),
  ],
);

/**
 * An append-only telemetry report from a machine.
 *
 * Machines post heartbeats reporting their runtime status (and, optionally, a
 * snapshot of slot stock levels). Each report is persisted here for history /
 * audit; the machine record carries the latest-status rollup and the reported
 * stock is applied to the machine's inventory slots at ingestion time.
 */
export const telemetryEvents = sqliteTable(
  "telemetry_events",
  {
    id: id(),
    machineId: text("machine_id")
      .notNull()
      .references(() => machines.id, { onDelete: "cascade" }),
    // Allowed: "ONLINE" | "OFFLINE" | "ERROR" (TELEMETRY_STATUSES)
    status: text("status").notNull(),
    // Optional device error context when status is "ERROR".
    errorCode: text("error_code"),
    message: text("message"),
    // JSON snapshot of the stock levels reported in this heartbeat, as sent by
    // the device: `[{ "code": "A1", "quantity": 7 }, ...]`. Kept verbatim for
    // audit even after the values are applied to inventory_slots.
    reportedStock: text("reported_stock"),
    // When the device says the report was generated (defaults to receipt time).
    reportedAt: integer("reported_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    // When the server received/persisted the report.
    createdAt: createdAt(),
  },
  (t) => [
    index("telemetry_events_machine_id_idx").on(t.machineId),
    index("telemetry_events_reported_at_idx").on(t.reportedAt),
    index("telemetry_events_machine_reported_idx").on(t.machineId, t.reportedAt),
  ],
);

/** A sellable product (catalog item), independent of any machine. */
export const products = sqliteTable(
  "products",
  {
    id: id(),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category"),
    // Price in integer cents.
    unitPriceCents: integer("unit_price_cents").notNull(),
    // Default low-stock threshold for this product, applied to any slot holding
    // it that doesn't set its own override. `null` means "fall back to the
    // fleet-wide default" (see lib/restock.ts). Quantity <= threshold is "low".
    lowStockThreshold: integer("low_stock_threshold"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("products_sku_unique").on(t.sku)],
);

/** A physical slot inside a machine that holds units of a product. */
export const inventorySlots = sqliteTable(
  "inventory_slots",
  {
    id: id(),
    machineId: text("machine_id")
      .notNull()
      .references(() => machines.id, { onDelete: "cascade" }),
    // Operator-facing slot code, e.g. "A1", "B3".
    code: text("code").notNull(),
    productId: text("product_id").references(() => products.id, { onDelete: "set null" }),
    capacity: integer("capacity").notNull().default(10),
    quantity: integer("quantity").notNull().default(0),
    // Per-slot low-stock threshold override. Takes precedence over the
    // product's default; `null` means "inherit" (product default, then the
    // fleet-wide default). See lib/restock.ts for the resolution order.
    lowStockThreshold: integer("low_stock_threshold"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("inventory_slots_machine_code_unique").on(t.machineId, t.code),
    index("inventory_slots_product_id_idx").on(t.productId),
  ],
);

/** A completed (or attempted) sale. Defined now; fleshed out in a later milestone. */
export const salesTransactions = sqliteTable(
  "sales_transactions",
  {
    id: id(),
    machineId: text("machine_id")
      .notNull()
      .references(() => machines.id, { onDelete: "cascade" }),
    slotId: text("slot_id").references(() => inventorySlots.id, { onDelete: "set null" }),
    productId: text("product_id").references(() => products.id, { onDelete: "set null" }),
    quantity: integer("quantity").notNull().default(1),
    // Snapshot of unit price at time of sale, in integer cents.
    unitPriceCents: integer("unit_price_cents").notNull(),
    // quantity * unitPriceCents, stored for reporting convenience.
    totalCents: integer("total_cents").notNull(),
    // Allowed: "CARD" | "CASH" | "MOBILE" | "UNKNOWN"
    paymentMethod: text("payment_method").notNull().default("UNKNOWN"),
    // Allowed: "COMPLETED" | "FAILED" | "REFUNDED"
    status: text("status").notNull().default("COMPLETED"),
    // Cashless-payment audit trail (M3). `paymentProvider` is the provider that
    // authorized/captured the charge (e.g. "stub"); `paymentRef` is that
    // provider's opaque charge/authorization reference, kept so a later refund
    // or reconciliation can address the original transaction. Both are `null`
    // for cash, unknown, or manually-entered ledger rows that never hit a
    // provider. No card numbers / PII are ever stored here.
    paymentProvider: text("payment_provider"),
    paymentRef: text("payment_ref"),
    occurredAt: integer("occurred_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    createdAt: createdAt(),
  },
  (t) => [
    index("sales_transactions_machine_id_idx").on(t.machineId),
    index("sales_transactions_product_id_idx").on(t.productId),
    index("sales_transactions_occurred_at_idx").on(t.occurredAt),
  ],
);

export type Machine = typeof machines.$inferSelect;
export type NewMachine = typeof machines.$inferInsert;
export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type InventorySlot = typeof inventorySlots.$inferSelect;
export type NewInventorySlot = typeof inventorySlots.$inferInsert;
export type Location = typeof locations.$inferSelect;
export type NewLocation = typeof locations.$inferInsert;
export type SalesTransaction = typeof salesTransactions.$inferSelect;
export type NewSalesTransaction = typeof salesTransactions.$inferInsert;
export type TelemetryEvent = typeof telemetryEvents.$inferSelect;
export type NewTelemetryEvent = typeof telemetryEvents.$inferInsert;
