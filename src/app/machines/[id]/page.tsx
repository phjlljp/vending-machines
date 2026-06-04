"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/client";
import { formatCents } from "@/lib/money";
import { effectiveThreshold } from "@/lib/restock";
import {
  type InventorySlot,
  type Location,
  type MachineStatus,
  type MachineWithSlots,
  type Product,
} from "@/lib/types";
import { EmptyState, ErrorBanner, Loading, StatusBadge, StockGauge } from "@/components/ui";

const STATUSES: MachineStatus[] = ["ONLINE", "OFFLINE", "MAINTENANCE", "DECOMMISSIONED"];

export default function MachineDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [machine, setMachine] = useState<MachineWithSlots | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [m, p, l] = await Promise.all([
        apiGet<MachineWithSlots>(`/api/machines/${id}`),
        apiGet<Product[]>("/api/products"),
        apiGet<Location[]>("/api/locations"),
      ]);
      setMachine(m);
      setProducts(p);
      setLocations(l);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load machine");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchMachine = async (patch: Record<string, unknown>) => {
    setError(null);
    try {
      await apiPatch(`/api/machines/${id}`, patch);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update machine");
    }
  };

  if (loading) return <main className="container"><Loading label="Loading machine…" /></main>;
  if (error && !machine)
    return (
      <main className="container">
        <div className="breadcrumb">
          <Link href="/">← Fleet</Link>
        </div>
        <ErrorBanner message={error} />
      </main>
    );
  if (!machine) return null;

  const location = locations.find((l) => l.id === machine.locationId) ?? null;

  return (
    <main className="container">
      <div className="breadcrumb">
        <Link href="/">← Fleet</Link>
      </div>

      <div className="toolbar">
        <div>
          <h1 className="page-title" style={{ marginBottom: "0.4rem" }}>
            {machine.name}
          </h1>
          <div className="btn-row">
            <StatusBadge status={machine.status} />
            <span className="muted">{machine.serialNumber}</span>
            {machine.model && <span className="muted">· {machine.model}</span>}
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="card" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <label className="field">
            Status
            <select
              value={machine.status}
              onChange={(e) => patchMachine({ status: e.target.value })}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Location
            <select
              value={machine.locationId ?? ""}
              onChange={(e) => patchMachine({ locationId: e.target.value || null })}
            >
              <option value="">Unassigned</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Address</span>
            <div style={{ paddingTop: "0.4rem" }}>
              {location
                ? [location.address, location.city, location.region].filter(Boolean).join(", ") ||
                  "—"
                : <span className="muted">No location assigned</span>}
            </div>
          </div>
        </div>
      </div>

      <h2 className="section-title">Inventory</h2>
      <InventoryEditor
        machineId={id}
        slots={machine.slots}
        products={products}
        onChanged={load}
        onError={setError}
      />
    </main>
  );
}

function InventoryEditor({
  machineId,
  slots,
  products,
  onChanged,
  onError,
}: {
  machineId: string;
  slots: InventorySlot[];
  products: Product[];
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [showAdd, setShowAdd] = useState(false);

  return (
    <>
      {slots.length === 0 ? (
        <EmptyState>No slots configured for this machine yet.</EmptyState>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Slot</th>
                <th>Product</th>
                <th>Quantity</th>
                <th>Capacity</th>
                <th>Low ≤</th>
                <th>Stock</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {slots.map((slot) => (
                <SlotRow
                  key={slot.id}
                  slot={slot}
                  products={products}
                  onChanged={onChanged}
                  onError={onError}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button onClick={() => setShowAdd((v) => !v)}>{showAdd ? "Cancel" : "+ Add slot"}</button>
      </div>

      {showAdd && (
        <AddSlotForm
          machineId={machineId}
          products={products}
          onCreated={async () => {
            setShowAdd(false);
            await onChanged();
          }}
          onError={onError}
        />
      )}
    </>
  );
}

function SlotRow({
  slot,
  products,
  onChanged,
  onError,
}: {
  slot: InventorySlot;
  products: Product[];
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [productId, setProductId] = useState(slot.productId ?? "");
  const [quantity, setQuantity] = useState(String(slot.quantity));
  const [capacity, setCapacity] = useState(String(slot.capacity));
  const [threshold, setThreshold] = useState(
    slot.lowStockThreshold === null ? "" : String(slot.lowStockThreshold),
  );
  const [saving, setSaving] = useState(false);

  // Re-sync when the underlying slot changes after a reload.
  useEffect(() => {
    setProductId(slot.productId ?? "");
    setQuantity(String(slot.quantity));
    setCapacity(String(slot.capacity));
    setThreshold(slot.lowStockThreshold === null ? "" : String(slot.lowStockThreshold));
  }, [slot.productId, slot.quantity, slot.capacity, slot.lowStockThreshold]);

  const savedThreshold = slot.lowStockThreshold === null ? "" : String(slot.lowStockThreshold);
  const dirty =
    productId !== (slot.productId ?? "") ||
    quantity !== String(slot.quantity) ||
    capacity !== String(slot.capacity) ||
    threshold !== savedThreshold;

  const product = products.find((p) => p.id === slot.productId) ?? null;
  // Resolve the effective threshold (slot → product → fleet default) so the
  // "low" indicator matches the alerts/restock API exactly.
  const effective = effectiveThreshold(slot, product);
  const low = !!slot.productId && slot.quantity <= effective;

  const save = async () => {
    const qty = Number(quantity);
    const cap = Number(capacity);
    if (!Number.isInteger(qty) || qty < 0 || !Number.isInteger(cap) || cap < 0) {
      onError("Quantity and capacity must be non-negative whole numbers.");
      return;
    }
    let thresholdValue: number | null = null;
    if (threshold.trim() !== "") {
      const t = Number(threshold);
      if (!Number.isInteger(t) || t < 0) {
        onError("Low-stock threshold must be a non-negative whole number (or blank to inherit).");
        return;
      }
      thresholdValue = t;
    }
    setSaving(true);
    try {
      await apiPatch(`/api/inventory-slots/${slot.id}`, {
        productId: productId || null,
        quantity: qty,
        capacity: cap,
        lowStockThreshold: thresholdValue,
      });
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Failed to save slot");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await apiDelete(`/api/inventory-slots/${slot.id}`);
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Failed to remove slot");
    } finally {
      setSaving(false);
    }
  };

  return (
    <tr>
      <td style={{ fontWeight: 600 }}>{slot.code}</td>
      <td>
        <select value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">— Empty —</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({formatCents(p.unitPriceCents)})
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          className="cell-input"
          type="number"
          min={0}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </td>
      <td>
        <input
          className="cell-input"
          type="number"
          min={0}
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
        />
      </td>
      <td>
        <input
          className="cell-input"
          type="number"
          min={0}
          value={threshold}
          placeholder={`${effective}`}
          title="Per-slot low-stock threshold. Blank inherits the product, then fleet, default."
          onChange={(e) => setThreshold(e.target.value)}
        />
      </td>
      <td>
        <StockGauge quantity={slot.quantity} capacity={slot.capacity} low={low} />
        {product && (
          <div className="muted" style={{ fontSize: "0.78rem" }}>
            {formatCents(product.unitPriceCents)}
          </div>
        )}
      </td>
      <td>
        <div className="row-actions">
          <button className="primary small" onClick={save} disabled={saving || !dirty}>
            {saving ? "…" : "Save"}
          </button>
          <button className="danger small" onClick={remove} disabled={saving}>
            Delete
          </button>
        </div>
      </td>
    </tr>
  );
}

function AddSlotForm({
  machineId,
  products,
  onCreated,
  onError,
}: {
  machineId: string;
  products: Product[];
  onCreated: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [code, setCode] = useState("");
  const [productId, setProductId] = useState("");
  const [capacity, setCapacity] = useState("10");
  const [quantity, setQuantity] = useState("0");
  const [threshold, setThreshold] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    let thresholdValue: number | undefined;
    if (threshold.trim() !== "") {
      const t = Number(threshold);
      if (!Number.isInteger(t) || t < 0) {
        onError("Low-stock threshold must be a non-negative whole number (or blank to inherit).");
        return;
      }
      thresholdValue = t;
    }
    setSaving(true);
    try {
      await apiPost("/api/inventory-slots", {
        machineId,
        code,
        productId: productId || undefined,
        capacity: Number(capacity),
        quantity: Number(quantity),
        lowStockThreshold: thresholdValue,
      });
      await onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add slot");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="card" style={{ marginTop: "1rem" }} onSubmit={submit}>
      <div className="form-grid">
        <label className="field">
          Slot code
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="A1" required />
        </label>
        <label className="field">
          Product
          <select value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">— Empty —</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Capacity
          <input
            type="number"
            min={0}
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
        </label>
        <label className="field">
          Quantity
          <input
            type="number"
            min={0}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </label>
        <button className="primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Add slot"}
        </button>
      </div>
    </form>
  );
}
