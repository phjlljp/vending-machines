"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiGet } from "@/lib/client";
import type { Location, RestockList } from "@/lib/types";
import { EmptyState, ErrorBanner, Loading, SeverityBadge, StockGauge } from "@/components/ui";

/**
 * Restock view: low-stock alerts rolled up into an actionable refill list,
 * grouped by location so an operator can plan an efficient route. Empty (OUT)
 * slots surface first within each machine.
 */
export default function RestockPage() {
  const [list, setList] = useState<RestockList | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationFilter, setLocationFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const query = locationFilter ? `?locationId=${encodeURIComponent(locationFilter)}` : "";
      const [r, l] = await Promise.all([
        apiGet<RestockList>(`/api/restock-list${query}`),
        apiGet<Location[]>("/api/locations"),
      ]);
      setList(r);
      setLocations(l);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load restock list");
    } finally {
      setLoading(false);
    }
  }, [locationFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = useMemo(
    () =>
      list ?? {
        groups: [],
        totalMachines: 0,
        totalItems: 0,
        totalRefillUnits: 0,
        outCount: 0,
      },
    [list],
  );

  return (
    <main className="container">
      <h1 className="page-title">Restock</h1>
      <p className="page-subtitle">
        Low-stock alerts and the refill list, grouped by location for an efficient route.
      </p>

      {error && <ErrorBanner message={error} />}

      <div className="stat-grid">
        <div className="stat">
          <div className="stat-value">{summary.totalMachines}</div>
          <div className="stat-label">Machines to visit</div>
        </div>
        <div className="stat">
          <div className="stat-value">{summary.totalItems}</div>
          <div className="stat-label">Slots to refill</div>
        </div>
        <div className="stat">
          <div className="stat-value">{summary.totalRefillUnits}</div>
          <div className="stat-label">Units to load</div>
        </div>
        <div className="stat">
          <div
            className="stat-value"
            style={{ color: summary.outCount ? "var(--bad)" : undefined }}
          >
            {summary.outCount}
          </div>
          <div className="stat-label">Out of stock</div>
        </div>
      </div>

      <div className="toolbar">
        <label
          className="field"
          style={{ flexDirection: "row", alignItems: "center", gap: "0.5rem" }}
        >
          <span>Location</span>
          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)}>
            <option value="">All locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <Loading label="Building restock list…" />
      ) : summary.groups.length === 0 ? (
        <EmptyState>
          Everything is stocked above its threshold. No restock needed
          {locationFilter ? " at this location" : ""}. 🎉
        </EmptyState>
      ) : (
        summary.groups.map((group) => (
          <section key={group.locationId ?? "unassigned"} style={{ marginBottom: "2rem" }}>
            <div className="toolbar" style={{ marginBottom: "0.5rem" }}>
              <h2 className="section-title" style={{ margin: 0 }}>
                {group.locationName ?? "Unassigned location"}
              </h2>
              <span className="muted">
                {group.machineCount} machine{group.machineCount === 1 ? "" : "s"} ·{" "}
                {group.totalRefillUnits} units
                {group.outCount > 0 ? ` · ${group.outCount} out` : ""}
              </span>
            </div>

            {group.machines.map((machine) => (
              <div className="card" key={machine.machineId} style={{ marginBottom: "1rem" }}>
                <div className="toolbar" style={{ marginBottom: "0.5rem" }}>
                  <Link href={`/machines/${machine.machineId}`} style={{ fontWeight: 600 }}>
                    {machine.machineName}
                  </Link>
                  <span className="muted">
                    {machine.machineSerial} · load {machine.totalRefillUnits} units
                  </span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Slot</th>
                        <th>Product</th>
                        <th>Severity</th>
                        <th>Stock</th>
                        <th>Threshold</th>
                        <th>Refill</th>
                      </tr>
                    </thead>
                    <tbody>
                      {machine.items.map((item) => (
                        <tr key={item.slotId}>
                          <td style={{ fontWeight: 600 }}>{item.slotCode}</td>
                          <td>
                            {item.productName ?? <span className="muted">—</span>}
                            {item.productSku && (
                              <div className="muted" style={{ fontSize: "0.78rem" }}>
                                {item.productSku}
                              </div>
                            )}
                          </td>
                          <td>
                            <SeverityBadge severity={item.severity} />
                          </td>
                          <td>
                            <StockGauge
                              quantity={item.quantity}
                              capacity={item.capacity}
                              low
                            />
                          </td>
                          <td className="muted">≤ {item.threshold}</td>
                          <td style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            +{item.refillQty}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </section>
        ))
      )}
    </main>
  );
}
