"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiGet } from "@/lib/client";
import { formatCents } from "@/lib/money";
import type { SalesAnalytics } from "@/lib/types";
import { EmptyState, ErrorBanner, Loading } from "@/components/ui";

const RANGES = [
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "All time", days: 0 },
] as const;

export default function AnalyticsPage() {
  const [analytics, setAnalytics] = useState<SalesAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rangeDays, setRangeDays] = useState<number>(30);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (rangeDays > 0) {
        const from = new Date(Date.now() - rangeDays * 86_400_000).toISOString();
        params.set("from", from);
      }
      const qs = params.toString();
      const data = await apiGet<SalesAnalytics>(`/api/analytics/sales${qs ? `?${qs}` : ""}`);
      setAnalytics(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load sales analytics");
    } finally {
      setLoading(false);
    }
  }, [rangeDays]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxDayRevenue = useMemo(
    () => Math.max(1, ...(analytics?.byDay.map((d) => d.revenueCents) ?? [0])),
    [analytics],
  );

  return (
    <main className="container">
      <h1 className="page-title">Sales analytics</h1>
      <p className="page-subtitle">Revenue, top sellers, and demand across the fleet.</p>

      {error && <ErrorBanner message={error} />}

      <div className="toolbar">
        <label
          className="field"
          style={{ flexDirection: "row", alignItems: "center", gap: "0.5rem" }}
        >
          <span>Range</span>
          <select value={rangeDays} onChange={(e) => setRangeDays(Number(e.target.value))}>
            {RANGES.map((r) => (
              <option key={r.label} value={r.days}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <Loading label="Loading sales analytics…" />
      ) : !analytics ? (
        <EmptyState>No analytics available.</EmptyState>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat">
              <div className="stat-value">{formatCents(analytics.totals.revenueCents)}</div>
              <div className="stat-label">Revenue</div>
            </div>
            <div className="stat">
              <div className="stat-value">{analytics.totals.units}</div>
              <div className="stat-label">Units sold</div>
            </div>
            <div className="stat">
              <div className="stat-value">{analytics.totals.transactions}</div>
              <div className="stat-label">Transactions</div>
            </div>
            <div className="stat">
              <div className="stat-value">
                {formatCents(analytics.totals.averageOrderValueCents)}
              </div>
              <div className="stat-label">Avg. order value</div>
            </div>
          </div>

          {analytics.totals.transactions === 0 ? (
            <EmptyState>No sales recorded in this range yet.</EmptyState>
          ) : (
            <>
              <section className="card" style={{ marginBottom: "1.5rem" }}>
                <h2 style={{ marginTop: 0 }}>Daily revenue</h2>
                <div
                  style={{ display: "flex", alignItems: "flex-end", gap: "0.4rem", height: 140 }}
                >
                  {analytics.byDay.map((d) => (
                    <div
                      key={d.date}
                      title={`${d.date}: ${formatCents(d.revenueCents)} · ${d.units} units`}
                      style={{
                        flex: 1,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 4,
                      }}
                    >
                      <div
                        style={{
                          width: "100%",
                          height: `${Math.round((d.revenueCents / maxDayRevenue) * 110)}px`,
                          minHeight: 2,
                          background: "var(--accent, #3b82f6)",
                          borderRadius: "3px 3px 0 0",
                        }}
                      />
                      <span className="muted" style={{ fontSize: "0.65rem" }}>
                        {d.date.slice(5)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="form-grid" style={{ alignItems: "start" }}>
                <RankTable
                  title="Top sellers (by units)"
                  rows={analytics.topSellers.map((t) => ({
                    label: t.productName ?? t.productId,
                    value: `${t.units} units`,
                    sub: formatCents(t.revenueCents),
                  }))}
                />
                <RankTable
                  title="Revenue by machine"
                  rows={analytics.byMachine.map((m) => ({
                    label: m.machineName ?? m.machineId,
                    value: formatCents(m.revenueCents),
                    sub: `${m.units} units · ${m.transactions} txns`,
                  }))}
                />
                <RankTable
                  title={`Demand (units/day · ${analytics.demand.windowDays}d window)`}
                  rows={analytics.demand.byProduct.map((p) => ({
                    label: p.productName ?? p.productId,
                    value: `${p.unitsPerDay}/day`,
                    sub: `${p.units} units total`,
                  }))}
                />
              </div>
            </>
          )}
        </>
      )}
    </main>
  );
}

function RankTable({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; value: string; sub?: string }[];
}) {
  return (
    <section className="card">
      <h2 style={{ marginTop: 0, fontSize: "1rem" }}>{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">No data.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.label}-${i}`}>
                  <td style={{ fontWeight: 600 }}>{r.label}</td>
                  <td style={{ textAlign: "right" }}>
                    {r.value}
                    {r.sub && (
                      <div className="muted" style={{ fontSize: "0.75rem" }}>
                        {r.sub}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
