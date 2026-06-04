/**
 * Low-stock alerts and restock-list generation.
 *
 * This is the single source of truth for "is this slot low?" and "what should
 * we refill?". It is pure (no DB, no `Date.now()`), so the threshold logic is
 * trivially testable and the API/dashboard share identical behaviour.
 *
 * ## Threshold resolution (most specific wins)
 *
 *   1. slot.lowStockThreshold      — per-slot override
 *   2. product.lowStockThreshold   — per-product default
 *   3. DEFAULT_LOW_STOCK_THRESHOLD — fleet-wide fallback
 *
 * A slot is "low" when it holds a product and its `quantity` is at or below the
 * resolved threshold. An *empty* slot (no product assigned) is never low —
 * there is nothing to restock.
 */

/** Fleet-wide fallback when neither the slot nor its product sets a threshold. */
export const DEFAULT_LOW_STOCK_THRESHOLD = 3;

/** `OUT` = empty (quantity 0, lost sales now); `LOW` = below threshold but not empty. */
export type AlertSeverity = "OUT" | "LOW";

export const ALERT_SEVERITIES = ["OUT", "LOW"] as const;

/** Minimal slot shape the logic needs (compatible with the Drizzle row type). */
export interface ThresholdSlot {
  id: string;
  machineId: string;
  code: string;
  productId: string | null;
  capacity: number;
  quantity: number;
  lowStockThreshold: number | null;
}

/** Minimal product shape the logic needs. */
export interface ThresholdProduct {
  id: string;
  sku: string;
  name: string;
  lowStockThreshold: number | null;
}

export interface ThresholdMachine {
  id: string;
  name: string;
  serialNumber: string;
  locationId: string | null;
}

export interface ThresholdLocation {
  id: string;
  name: string;
}

/**
 * Resolve the effective low-stock threshold for a slot, honouring the
 * slot override first, then the product default, then the fleet-wide fallback.
 */
export function effectiveThreshold(
  slot: Pick<ThresholdSlot, "lowStockThreshold">,
  product: Pick<ThresholdProduct, "lowStockThreshold"> | null | undefined,
  fallback: number = DEFAULT_LOW_STOCK_THRESHOLD,
): number {
  if (slot.lowStockThreshold != null) return slot.lowStockThreshold;
  if (product?.lowStockThreshold != null) return product.lowStockThreshold;
  return fallback;
}

/** A low-stock alert for a single slot. */
export interface LowStockAlert {
  machineId: string;
  slotId: string;
  slotCode: string;
  productId: string | null;
  productName: string | null;
  productSku: string | null;
  quantity: number;
  capacity: number;
  threshold: number;
  severity: AlertSeverity;
  /** Units needed to refill to capacity (never negative). */
  refillQty: number;
}

/**
 * Build the alert for one slot, or `null` if the slot is empty or stocked above
 * its threshold. `product` should be the product the slot holds (may be null).
 */
export function buildAlert(
  slot: ThresholdSlot,
  product: ThresholdProduct | null | undefined,
  fallback: number = DEFAULT_LOW_STOCK_THRESHOLD,
): LowStockAlert | null {
  if (!slot.productId) return null; // empty slot: nothing to restock
  const threshold = effectiveThreshold(slot, product, fallback);
  if (slot.quantity > threshold) return null;
  return {
    machineId: slot.machineId,
    slotId: slot.id,
    slotCode: slot.code,
    productId: slot.productId,
    productName: product?.name ?? null,
    productSku: product?.sku ?? null,
    quantity: slot.quantity,
    capacity: slot.capacity,
    threshold,
    severity: slot.quantity <= 0 ? "OUT" : "LOW",
    refillQty: Math.max(0, slot.capacity - slot.quantity),
  };
}

/**
 * Build all low-stock alerts across a set of slots. Alerts are ordered by
 * severity (OUT before LOW), then machine, then slot code, so the most urgent
 * (already-empty) slots surface first.
 */
export function buildAlerts(
  slots: ThresholdSlot[],
  productsById: Map<string, ThresholdProduct>,
  fallback: number = DEFAULT_LOW_STOCK_THRESHOLD,
): LowStockAlert[] {
  const alerts: LowStockAlert[] = [];
  for (const slot of slots) {
    const product = slot.productId ? productsById.get(slot.productId) : null;
    const alert = buildAlert(slot, product, fallback);
    if (alert) alerts.push(alert);
  }
  return alerts.sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.machineId.localeCompare(b.machineId) ||
      a.slotCode.localeCompare(b.slotCode),
  );
}

function severityRank(s: AlertSeverity): number {
  return s === "OUT" ? 0 : 1;
}

/** A line in a machine's restock list — one slot to refill. */
export interface RestockItem {
  slotId: string;
  slotCode: string;
  productId: string;
  productName: string | null;
  productSku: string | null;
  quantity: number;
  capacity: number;
  threshold: number;
  /** Units to add to reach capacity. */
  refillQty: number;
  severity: AlertSeverity;
}

/** Per-machine restock work. */
export interface MachineRestock {
  machineId: string;
  machineName: string;
  machineSerial: string;
  items: RestockItem[];
  /** Total units to load for this machine. */
  totalRefillUnits: number;
  outCount: number;
}

/** A location's machines that need a visit, for route planning. */
export interface LocationRestockGroup {
  locationId: string | null;
  locationName: string | null;
  machines: MachineRestock[];
  machineCount: number;
  totalRefillUnits: number;
  outCount: number;
}

/** The full restock list, grouped by location for route efficiency. */
export interface RestockList {
  groups: LocationRestockGroup[];
  totalMachines: number;
  totalItems: number;
  totalRefillUnits: number;
  outCount: number;
}

/**
 * Generate a restock list from the fleet's slots, grouped by location so an
 * operator can plan an efficient refill route. Only machines with at least one
 * low/empty slot appear. Locations and machines are ordered by name;
 * unassigned-location machines sort last under a `null` group.
 */
export function buildRestockList(
  input: {
    machines: ThresholdMachine[];
    slots: ThresholdSlot[];
    products: ThresholdProduct[];
    locations: ThresholdLocation[];
  },
  fallback: number = DEFAULT_LOW_STOCK_THRESHOLD,
): RestockList {
  const productsById = new Map(input.products.map((p) => [p.id, p]));
  const machinesById = new Map(input.machines.map((m) => [m.id, m]));
  const locationsById = new Map(input.locations.map((l) => [l.id, l]));

  // Collect low-stock items per machine.
  const itemsByMachine = new Map<string, RestockItem[]>();
  for (const slot of input.slots) {
    if (!machinesById.has(slot.machineId)) continue;
    const product = slot.productId ? productsById.get(slot.productId) : null;
    const alert = buildAlert(slot, product, fallback);
    if (!alert || !alert.productId) continue;
    const list = itemsByMachine.get(slot.machineId) ?? [];
    list.push({
      slotId: alert.slotId,
      slotCode: alert.slotCode,
      productId: alert.productId,
      productName: alert.productName,
      productSku: alert.productSku,
      quantity: alert.quantity,
      capacity: alert.capacity,
      threshold: alert.threshold,
      refillQty: alert.refillQty,
      severity: alert.severity,
    });
    itemsByMachine.set(slot.machineId, list);
  }

  // Build per-machine restock blocks, ordered by slot code.
  const machineBlocks: MachineRestock[] = [];
  for (const [machineId, items] of itemsByMachine) {
    const machine = machinesById.get(machineId)!;
    items.sort((a, b) => a.slotCode.localeCompare(b.slotCode));
    machineBlocks.push({
      machineId,
      machineName: machine.name,
      machineSerial: machine.serialNumber,
      items,
      totalRefillUnits: items.reduce((sum, it) => sum + it.refillQty, 0),
      outCount: items.filter((it) => it.severity === "OUT").length,
    });
  }

  // Group machines by location.
  const groupsByLocation = new Map<string | null, MachineRestock[]>();
  for (const block of machineBlocks) {
    const machine = machinesById.get(block.machineId)!;
    const key = machine.locationId ?? null;
    const list = groupsByLocation.get(key) ?? [];
    list.push(block);
    groupsByLocation.set(key, list);
  }

  const groups: LocationRestockGroup[] = [];
  for (const [locationId, machines] of groupsByLocation) {
    machines.sort((a, b) => a.machineName.localeCompare(b.machineName));
    const location = locationId ? locationsById.get(locationId) : null;
    groups.push({
      locationId,
      locationName: location?.name ?? null,
      machines,
      machineCount: machines.length,
      totalRefillUnits: machines.reduce((sum, m) => sum + m.totalRefillUnits, 0),
      outCount: machines.reduce((sum, m) => sum + m.outCount, 0),
    });
  }
  // Named locations first (alphabetical); the unassigned (null) group sorts last.
  groups.sort((a, b) => {
    if (a.locationId === null) return 1;
    if (b.locationId === null) return -1;
    return (a.locationName ?? "").localeCompare(b.locationName ?? "");
  });

  return {
    groups,
    totalMachines: machineBlocks.length,
    totalItems: machineBlocks.reduce((sum, m) => sum + m.items.length, 0),
    totalRefillUnits: machineBlocks.reduce((sum, m) => sum + m.totalRefillUnits, 0),
    outCount: machineBlocks.reduce((sum, m) => sum + m.outCount, 0),
  };
}
