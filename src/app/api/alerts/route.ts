import { badRequest, handle, ok } from "@/lib/api";
import { loadFleet } from "@/lib/fleet";
import {
  ALERT_SEVERITIES,
  buildAlerts,
  DEFAULT_LOW_STOCK_THRESHOLD,
  type AlertSeverity,
} from "@/lib/restock";

export const dynamic = "force-dynamic";

/** Parse an optional non-negative integer query param. */
function intParam(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw badRequest(`"${key}" must be a non-negative integer`);
  return n;
}

/**
 * GET /api/alerts — low-stock alerts across the fleet.
 *
 * Each alert is a slot at or below its effective threshold (slot override →
 * product default → fleet default). Alerts carry machine + location context so
 * the dashboard can render them without extra lookups.
 *
 * Query params (all optional):
 *   - machineId  — only this machine's slots
 *   - locationId — only machines at this location
 *   - severity   — "OUT" | "LOW"
 *   - threshold  — override the fleet-wide default (slot/product overrides still win)
 *
 * Returns `{ alerts, summary: { total, out, low } }`.
 */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const machineId = url.searchParams.get("machineId");
  const locationId = url.searchParams.get("locationId");
  const fallback = intParam(url, "threshold") ?? DEFAULT_LOW_STOCK_THRESHOLD;

  const severityParam = url.searchParams.get("severity") as AlertSeverity | null;
  if (severityParam && !ALERT_SEVERITIES.includes(severityParam)) {
    throw badRequest(`"severity" must be one of: ${ALERT_SEVERITIES.join(", ")}`);
  }

  const fleet = await loadFleet();
  const productsById = new Map(fleet.products.map((p) => [p.id, p]));
  const machinesById = new Map(fleet.machines.map((m) => [m.id, m]));
  const locationsById = new Map(fleet.locations.map((l) => [l.id, l]));

  const slots = machineId ? fleet.slots.filter((s) => s.machineId === machineId) : fleet.slots;

  const alerts = buildAlerts(slots, productsById, fallback)
    .map((a) => {
      const machine = machinesById.get(a.machineId);
      const machineLocationId = machine?.locationId ?? null;
      const location = machineLocationId ? locationsById.get(machineLocationId) : null;
      return {
        ...a,
        machineName: machine?.name ?? null,
        machineSerial: machine?.serialNumber ?? null,
        locationId: machineLocationId,
        locationName: location?.name ?? null,
      };
    })
    .filter((a) => (locationId ? a.locationId === locationId : true))
    .filter((a) => (severityParam ? a.severity === severityParam : true));

  const summary = {
    total: alerts.length,
    out: alerts.filter((a) => a.severity === "OUT").length,
    low: alerts.filter((a) => a.severity === "LOW").length,
  };

  return ok({ alerts, summary });
});
