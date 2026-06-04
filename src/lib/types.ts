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
  createdAt: string;
  updatedAt: string;
}

/** Shape returned by `GET /api/machines/:id`. */
export type MachineWithSlots = Machine & { slots: InventorySlot[] };

/** Quantity at or below this is treated as "low stock" across the UI. */
export const LOW_STOCK_THRESHOLD = 3;
