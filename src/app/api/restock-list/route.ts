import { badRequest, handle, ok } from "@/lib/api";
import { loadFleet } from "@/lib/fleet";
import { buildRestockList, DEFAULT_LOW_STOCK_THRESHOLD } from "@/lib/restock";

export const dynamic = "force-dynamic";

function intParam(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw badRequest(`"${key}" must be a non-negative integer`);
  return n;
}

/**
 * GET /api/restock-list — what to refill, grouped by location for route
 * efficiency. Only machines with at least one low/empty slot are included; each
 * item carries the units needed to refill to capacity.
 *
 * Query params (all optional):
 *   - locationId — only machines at this location
 *   - machineId  — only this machine
 *   - threshold  — override the fleet-wide default (slot/product overrides still win)
 *
 * Returns the `RestockList` shape from lib/restock.ts (groups + roll-up totals).
 */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const locationId = url.searchParams.get("locationId");
  const machineId = url.searchParams.get("machineId");
  const fallback = intParam(url, "threshold") ?? DEFAULT_LOW_STOCK_THRESHOLD;

  const fleet = await loadFleet();

  let machines = fleet.machines;
  if (locationId) machines = machines.filter((m) => m.locationId === locationId);
  if (machineId) machines = machines.filter((m) => m.id === machineId);

  const list = buildRestockList(
    { machines, slots: fleet.slots, products: fleet.products, locations: fleet.locations },
    fallback,
  );

  return ok(list);
});
