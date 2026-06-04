"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiGet, apiPost } from "@/lib/client";
import {
  type AlertsResponse,
  type InventorySlot,
  type Location,
  type Machine,
  type MachineStatus,
} from "@/lib/types";
import { EmptyState, ErrorBanner, Loading, StatusBadge, StockGauge } from "@/components/ui";

const STATUSES: MachineStatus[] = ["ONLINE", "OFFLINE", "MAINTENANCE", "DECOMMISSIONED"];

interface FleetRow {
  machine: Machine;
  locationName: string | null;
  quantity: number;
  capacity: number;
  slotCount: number;
  lowCount: number;
}

export default function FleetPage() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [slots, setSlots] = useState<InventorySlot[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [alerts, setAlerts] = useState<AlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<MachineStatus | "">("");
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [m, s, l, a] = await Promise.all([
        apiGet<Machine[]>("/api/machines"),
        apiGet<InventorySlot[]>("/api/inventory-slots"),
        apiGet<Location[]>("/api/locations"),
        apiGet<AlertsResponse>("/api/alerts"),
      ]);
      setMachines(m);
      setSlots(s);
      setLocations(l);
      setAlerts(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load fleet");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Authoritative low-stock counts come from the alerts API (which resolves the
  // slot → product → fleet threshold), keyed by machine.
  const lowByMachine = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of alerts?.alerts ?? []) {
      map.set(a.machineId, (map.get(a.machineId) ?? 0) + 1);
    }
    return map;
  }, [alerts]);

  const rows = useMemo<FleetRow[]>(() => {
    const locName = new Map(locations.map((l) => [l.id, l.name]));
    const byMachine = new Map<string, InventorySlot[]>();
    for (const slot of slots) {
      const list = byMachine.get(slot.machineId) ?? [];
      list.push(slot);
      byMachine.set(slot.machineId, list);
    }
    return machines.map((machine) => {
      const ms = byMachine.get(machine.id) ?? [];
      return {
        machine,
        locationName: machine.locationId ? (locName.get(machine.locationId) ?? null) : null,
        quantity: ms.reduce((sum, s) => sum + s.quantity, 0),
        capacity: ms.reduce((sum, s) => sum + s.capacity, 0),
        slotCount: ms.length,
        lowCount: lowByMachine.get(machine.id) ?? 0,
      };
    });
  }, [machines, slots, locations, lowByMachine]);

  const visible = statusFilter ? rows.filter((r) => r.machine.status === statusFilter) : rows;

  const summary = useMemo(() => {
    const online = machines.filter((m) => m.status === "ONLINE").length;
    const attention = machines.filter(
      (m) => m.status === "OFFLINE" || m.status === "MAINTENANCE",
    ).length;
    const lowMachines = rows.filter((r) => r.lowCount > 0).length;
    return { total: machines.length, online, attention, lowMachines };
  }, [machines, rows]);

  return (
    <main className="container">
      <h1 className="page-title">Fleet</h1>
      <p className="page-subtitle">Every machine in the field, with live status and stock.</p>

      {error && <ErrorBanner message={error} />}

      <div className="stat-grid">
        <div className="stat">
          <div className="stat-value">{summary.total}</div>
          <div className="stat-label">Machines</div>
        </div>
        <div className="stat">
          <div className="stat-value" style={{ color: "var(--good)" }}>
            {summary.online}
          </div>
          <div className="stat-label">Online</div>
        </div>
        <div className="stat">
          <div className="stat-value" style={{ color: "var(--warn)" }}>
            {summary.attention}
          </div>
          <div className="stat-label">Offline / maintenance</div>
        </div>
        <div className="stat">
          <div className="stat-value" style={{ color: summary.lowMachines ? "var(--warn)" : undefined }}>
            {summary.lowMachines}
          </div>
          <div className="stat-label">Machines low on stock</div>
        </div>
      </div>

      <div className="toolbar">
        <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: "0.5rem" }}>
          <span>Status</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as MachineStatus | "")}
          >
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" onClick={() => setShowAdd((v) => !v)}>
          {showAdd ? "Cancel" : "+ Add machine"}
        </button>
      </div>

      {showAdd && (
        <AddMachineForm
          locations={locations}
          onCreated={() => {
            setShowAdd(false);
            void load();
          }}
        />
      )}

      {loading ? (
        <Loading label="Loading fleet…" />
      ) : visible.length === 0 ? (
        <EmptyState>
          {machines.length === 0
            ? "No machines yet. Add your first machine to get started."
            : "No machines match this filter."}
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Machine</th>
                <th>Status</th>
                <th>Location</th>
                <th>Stock</th>
                <th>Slots</th>
                <th>Low</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ machine, locationName, quantity, capacity, slotCount, lowCount }) => (
                <tr key={machine.id}>
                  <td>
                    <Link href={`/machines/${machine.id}`} style={{ fontWeight: 600 }}>
                      {machine.name}
                    </Link>
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      {machine.serialNumber}
                      {machine.model ? ` · ${machine.model}` : ""}
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={machine.status} />
                  </td>
                  <td>{locationName ?? <span className="muted">Unassigned</span>}</td>
                  <td>
                    {capacity > 0 ? (
                      <StockGauge quantity={quantity} capacity={capacity} low={lowCount > 0} />
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{slotCount}</td>
                  <td>
                    {lowCount > 0 ? (
                      <span className="badge badge-low">{lowCount} low</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

function AddMachineForm({
  locations,
  onCreated,
}: {
  locations: Location[];
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [model, setModel] = useState("");
  const [status, setStatus] = useState<MachineStatus>("OFFLINE");
  const [locationId, setLocationId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiPost("/api/machines", {
        name,
        serialNumber,
        model: model || undefined,
        status,
        locationId: locationId || undefined,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add machine");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="card" style={{ marginBottom: "1.5rem" }} onSubmit={submit}>
      {error && <ErrorBanner message={error} />}
      <div className="form-grid">
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="field">
          Serial number
          <input
            value={serialNumber}
            onChange={(e) => setSerialNumber(e.target.value)}
            required
          />
        </label>
        <label className="field">
          Model
          <input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <label className="field">
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as MachineStatus)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Location
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Unassigned</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Add machine"}
        </button>
      </div>
    </form>
  );
}
