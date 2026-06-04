/**
 * Plain client-facing types for the operator dashboard.
 *
 * These mirror the API response shapes (`src/db/schema.ts`) but are declared
 * standalone so client components never import the Drizzle/`node:sqlite` schema
 * module into the browser bundle. Timestamps arrive as ISO strings over JSON.
 */

export type MachineStatus = "ONLINE" | "OFFLINE" | "MAINTENANCE" | "DECOMMISSIONED";

export interface Location {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  region: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Machine {
  id: string;
  name: string;
  model: string | null;
  serialNumber: string;
  status: MachineStatus;
  locationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category: string | null;
  unitPriceCents: number;
  /** Default low-stock threshold for this product; null = inherit fleet default. */
  lowStockThreshold: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventorySlot {
  id: string;
  machineId: string;
  code: string;
  productId: string | null;
  capacity: number;
  quantity: number;
  /** Per-slot low-stock threshold override; null = inherit (product, then fleet). */
  lowStockThreshold: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Shape returned by `GET /api/machines/:id`. */
export type MachineWithSlots = Machine & { slots: InventorySlot[] };

export type AlertSeverity = "OUT" | "LOW";

/** A low-stock alert row from `GET /api/alerts`. */
export interface LowStockAlert {
  machineId: string;
  machineName: string | null;
  machineSerial: string | null;
  locationId: string | null;
  locationName: string | null;
  slotId: string;
  slotCode: string;
  productId: string | null;
  productName: string | null;
  productSku: string | null;
  quantity: number;
  capacity: number;
  threshold: number;
  severity: AlertSeverity;
  refillQty: number;
}

export interface AlertsResponse {
  alerts: LowStockAlert[];
  summary: { total: number; out: number; low: number };
}

/** Restock list shapes from `GET /api/restock-list`. */
export interface RestockItem {
  slotId: string;
  slotCode: string;
  productId: string;
  productName: string | null;
  productSku: string | null;
  quantity: number;
  capacity: number;
  threshold: number;
  refillQty: number;
  severity: AlertSeverity;
}

export interface MachineRestock {
  machineId: string;
  machineName: string;
  machineSerial: string;
  items: RestockItem[];
  totalRefillUnits: number;
  outCount: number;
}

export interface LocationRestockGroup {
  locationId: string | null;
  locationName: string | null;
  machines: MachineRestock[];
  machineCount: number;
  totalRefillUnits: number;
  outCount: number;
}

export interface RestockList {
  groups: LocationRestockGroup[];
  totalMachines: number;
  totalItems: number;
  totalRefillUnits: number;
  outCount: number;
}

/**
 * Fleet-wide fallback low-stock threshold (mirrors lib/restock.ts). The
 * authoritative per-slot resolution (slot → product → this default) lives in
 * `lib/restock.ts`; the API computes alerts/restock with it.
 */
export const LOW_STOCK_THRESHOLD = 3;

export type PaymentMethod = "CARD" | "CASH" | "MOBILE" | "UNKNOWN";
export type TransactionStatus = "COMPLETED" | "FAILED" | "REFUNDED";

/** A recorded sale, mirroring `sales_transactions`. */
export interface Sale {
  id: string;
  machineId: string;
  slotId: string | null;
  productId: string | null;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  paymentMethod: PaymentMethod;
  status: TransactionStatus;
  /** Provider that handled the cashless charge (e.g. "stub"); null otherwise. */
  paymentProvider: string | null;
  /** Provider's charge/authorization reference; null for cash/unknown/manual. */
  paymentRef: string | null;
  occurredAt: string;
  createdAt: string;
}

/** Sales-analytics shape returned by `GET /api/analytics/sales`. */
export interface SalesAnalytics {
  range: { from: string | null; to: string | null };
  totals: {
    revenueCents: number;
    units: number;
    transactions: number;
    averageOrderValueCents: number;
    excludedCount: number;
  };
  byMachine: {
    machineId: string;
    machineName: string | null;
    revenueCents: number;
    units: number;
    transactions: number;
  }[];
  byProduct: {
    productId: string;
    productName: string | null;
    revenueCents: number;
    units: number;
    transactions: number;
  }[];
  byDay: { date: string; revenueCents: number; units: number; transactions: number }[];
  topSellers: {
    productId: string;
    productName: string | null;
    units: number;
    revenueCents: number;
  }[];
  demand: {
    windowDays: number;
    overallUnitsPerDay: number;
    byProduct: {
      productId: string;
      productName: string | null;
      units: number;
      unitsPerDay: number;
    }[];
  };
}
