// Allowed values for the schema's documented TEXT "enum" columns.
//
// SQLite has no native enums, so these columns are plain TEXT (see schema.ts).
// Centralizing the allowed values here lets the API validate input and lets
// the move to Postgres enums (later milestone) reference a single source.

export const MACHINE_STATUSES = ["ONLINE", "OFFLINE", "MAINTENANCE", "DECOMMISSIONED"] as const;
export type MachineStatus = (typeof MACHINE_STATUSES)[number];

// Health reported by a machine in a telemetry heartbeat. This is the device's
// self-reported runtime state and is intentionally separate from the
// operator-managed lifecycle `MACHINE_STATUSES` above (e.g. a machine can be
// operationally MAINTENANCE while still reporting telemetry).
export const TELEMETRY_STATUSES = ["ONLINE", "OFFLINE", "ERROR"] as const;
export type TelemetryStatus = (typeof TELEMETRY_STATUSES)[number];

// Derived health surfaced on the machine record / API. It is computed from the
// latest telemetry plus a staleness rule (see lib/health.ts): a machine that
// has not reported within the staleness window is OFFLINE regardless of its
// last reported status; one that has never reported is UNKNOWN.
export const MACHINE_HEALTHS = ["ONLINE", "OFFLINE", "ERROR", "UNKNOWN"] as const;
export type MachineHealth = (typeof MACHINE_HEALTHS)[number];

export const PAYMENT_METHODS = ["CARD", "CASH", "MOBILE", "UNKNOWN"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const TRANSACTION_STATUSES = ["COMPLETED", "FAILED", "REFUNDED"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];
