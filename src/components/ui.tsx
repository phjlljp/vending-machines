import type { AlertSeverity, MachineStatus } from "@/lib/types";

const STATUS_LABELS: Record<MachineStatus, string> = {
  ONLINE: "Online",
  OFFLINE: "Offline",
  MAINTENANCE: "Maintenance",
  DECOMMISSIONED: "Decommissioned",
};

/** Coloured pill for a machine's operational status. */
export function StatusBadge({ status }: { status: MachineStatus }) {
  return (
    <span className={`badge badge-${status.toLowerCase()}`}>
      <span className="dot" />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

/** Horizontal fill gauge for stock level, e.g. "7 / 10". Turns amber when low. */
export function StockGauge({
  quantity,
  capacity,
  low,
}: {
  quantity: number;
  capacity: number;
  low?: boolean;
}) {
  const pct = capacity > 0 ? Math.min(100, Math.round((quantity / capacity) * 100)) : 0;
  return (
    <div className="gauge">
      <div className="gauge-track">
        <div className={`gauge-fill${low ? " low" : ""}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="gauge-label">
        {quantity} / {capacity}
      </span>
    </div>
  );
}

/** Pill for a low-stock alert severity: OUT (empty) or LOW. */
export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  return (
    <span className={`badge badge-${severity === "OUT" ? "out" : "low"}`}>
      <span className="dot" />
      {severity === "OUT" ? "Out" : "Low"}
    </span>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="banner banner-error" role="alert">
      {message}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <div className="loading">{label}</div>;
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
