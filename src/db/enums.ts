// Allowed values for the schema's documented TEXT "enum" columns.
//
// SQLite has no native enums, so these columns are plain TEXT (see schema.ts).
// Centralizing the allowed values here lets the API validate input and lets
// the move to Postgres enums (later milestone) reference a single source.

export const MACHINE_STATUSES = ["ONLINE", "OFFLINE", "MAINTENANCE", "DECOMMISSIONED"] as const;
export type MachineStatus = (typeof MACHINE_STATUSES)[number];

export const PAYMENT_METHODS = ["CARD", "CASH", "MOBILE", "UNKNOWN"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const TRANSACTION_STATUSES = ["COMPLETED", "FAILED", "REFUNDED"] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];
