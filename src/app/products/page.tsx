"use client";

import { useCallback, useEffect, useState } from "react";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/client";
import { formatCents } from "@/lib/money";
import type { Product } from "@/lib/types";
import { EmptyState, ErrorBanner, Loading } from "@/components/ui";

/** Parse a dollar string ("1.50") into integer cents. Returns null if invalid. */
function dollarsToCents(input: string): number | null {
  const value = Number(input);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setProducts(await apiGet<Product[]>("/api/products"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load products");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="container">
      <h1 className="page-title">Products</h1>
      <p className="page-subtitle">The catalog of items your machines can sell.</p>

      {error && <ErrorBanner message={error} />}

      <div className="toolbar">
        <span className="muted">{products.length} products</span>
        <button className="primary" onClick={() => setShowAdd((v) => !v)}>
          {showAdd ? "Cancel" : "+ Add product"}
        </button>
      </div>

      {showAdd && (
        <AddProductForm
          onCreated={async () => {
            setShowAdd(false);
            await load();
          }}
          onError={setError}
        />
      )}

      {loading ? (
        <Loading label="Loading products…" />
      ) : products.length === 0 ? (
        <EmptyState>No products yet. Add one to start stocking machines.</EmptyState>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Name</th>
                <th>Category</th>
                <th>Price</th>
                <th>Low ≤</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  onChanged={load}
                  onError={setError}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

function ProductRow({
  product,
  onChanged,
  onError,
}: {
  product: Product;
  onChanged: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [sku, setSku] = useState(product.sku);
  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.category ?? "");
  const [price, setPrice] = useState((product.unitPriceCents / 100).toFixed(2));
  const [threshold, setThreshold] = useState(
    product.lowStockThreshold === null ? "" : String(product.lowStockThreshold),
  );
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setSku(product.sku);
    setName(product.name);
    setCategory(product.category ?? "");
    setPrice((product.unitPriceCents / 100).toFixed(2));
    setThreshold(product.lowStockThreshold === null ? "" : String(product.lowStockThreshold));
  };

  const save = async () => {
    const cents = dollarsToCents(price);
    if (cents === null) {
      onError("Price must be a non-negative number.");
      return;
    }
    let thresholdValue: number | null = null;
    if (threshold.trim() !== "") {
      const t = Number(threshold);
      if (!Number.isInteger(t) || t < 0) {
        onError("Low-stock threshold must be a non-negative whole number (or blank for none).");
        return;
      }
      thresholdValue = t;
    }
    setSaving(true);
    try {
      await apiPatch(`/api/products/${product.id}`, {
        sku,
        name,
        category: category || null,
        unitPriceCents: cents,
        lowStockThreshold: thresholdValue,
      });
      setEditing(false);
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Failed to save product");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await apiDelete(`/api/products/${product.id}`);
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Failed to delete product");
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <tr>
        <td style={{ fontFamily: "monospace" }}>{product.sku}</td>
        <td>
          <div style={{ fontWeight: 600 }}>{product.name}</div>
          {product.description && (
            <div className="muted" style={{ fontSize: "0.8rem" }}>
              {product.description}
            </div>
          )}
        </td>
        <td>{product.category ?? <span className="muted">—</span>}</td>
        <td style={{ fontVariantNumeric: "tabular-nums" }}>
          {formatCents(product.unitPriceCents)}
        </td>
        <td>
          {product.lowStockThreshold === null ? (
            <span className="muted">—</span>
          ) : (
            product.lowStockThreshold
          )}
        </td>
        <td>
          <div className="row-actions">
            <button className="small" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className="danger small" onClick={remove} disabled={saving}>
              Delete
            </button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td>
        <input
          style={{ width: "7rem" }}
          value={sku}
          onChange={(e) => setSku(e.target.value)}
        />
      </td>
      <td>
        <input style={{ width: "100%" }} value={name} onChange={(e) => setName(e.target.value)} />
      </td>
      <td>
        <input
          style={{ width: "8rem" }}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
      </td>
      <td>
        <input
          className="cell-input"
          type="number"
          step="0.01"
          min={0}
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </td>
      <td>
        <input
          className="cell-input"
          type="number"
          min={0}
          value={threshold}
          placeholder="—"
          title="Default low-stock threshold for this product. Blank = use the fleet default."
          onChange={(e) => setThreshold(e.target.value)}
        />
      </td>
      <td>
        <div className="row-actions">
          <button className="primary small" onClick={save} disabled={saving}>
            {saving ? "…" : "Save"}
          </button>
          <button
            className="small"
            onClick={() => {
              reset();
              setEditing(false);
            }}
            disabled={saving}
          >
            Cancel
          </button>
        </div>
      </td>
    </tr>
  );
}

function AddProductForm({
  onCreated,
  onError,
}: {
  onCreated: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [price, setPrice] = useState("");
  const [description, setDescription] = useState("");
  const [threshold, setThreshold] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = dollarsToCents(price);
    if (cents === null) {
      onError("Price must be a non-negative number.");
      return;
    }
    let thresholdValue: number | undefined;
    if (threshold.trim() !== "") {
      const t = Number(threshold);
      if (!Number.isInteger(t) || t < 0) {
        onError("Low-stock threshold must be a non-negative whole number (or blank for none).");
        return;
      }
      thresholdValue = t;
    }
    setSaving(true);
    try {
      await apiPost("/api/products", {
        sku,
        name,
        category: category || undefined,
        description: description || undefined,
        unitPriceCents: cents,
        lowStockThreshold: thresholdValue,
      });
      await onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add product");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="card" style={{ marginBottom: "1.5rem" }} onSubmit={submit}>
      <div className="form-grid">
        <label className="field">
          SKU
          <input value={sku} onChange={(e) => setSku(e.target.value)} required />
        </label>
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="field">
          Category
          <input value={category} onChange={(e) => setCategory(e.target.value)} />
        </label>
        <label className="field">
          Price (USD)
          <input
            type="number"
            step="0.01"
            min={0}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="1.50"
            required
          />
        </label>
        <label className="field">
          Low-stock threshold
          <input
            type="number"
            min={0}
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            placeholder="Fleet default"
          />
        </label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          Description
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <button className="primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Add product"}
        </button>
      </div>
    </form>
  );
}
