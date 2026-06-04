import type { MachineHealth, TelemetryStatus } from "@/db/enums";
import type { Machine } from "@/db/schema";

/**
 * Machine health derivation.
 *
 * A machine's *health* is distinct from its operator-managed lifecycle
 * `status`. Health is derived purely from telemetry:
 *
 *   - never reported (`lastSeenAt == null`)            → "UNKNOWN"
 *   - last report older than the staleness window      → "OFFLINE" (unreachable)
 *   - otherwise                                        → the last reported status
 *
 * The staleness rule means a machine that stops sending heartbeats is surfaced
 * as OFFLINE even if its final report said "ONLINE" — the dashboard should
 * treat silence as down.
 */

/** A machine that hasn't reported within this many seconds is treated as stale (→ OFFLINE). */
export const DEFAULT_STALE_AFTER_SECONDS = 600; // 10 minutes

/** The telemetry-derived fields we attach to a machine in API responses. */
export type MachineHealthFields = {
  lastSeenAt: Date | null;
  lastReportedStatus: TelemetryStatus | null;
  health: MachineHealth;
};

type HealthInput = Pick<Machine, "lastSeenAt" | "lastReportedStatus">;

/** Derive a machine's health from its telemetry rollup at a given instant. */
export function deriveHealth(
  machine: HealthInput,
  now: Date = new Date(),
  staleAfterSeconds: number = DEFAULT_STALE_AFTER_SECONDS,
): MachineHealth {
  if (!machine.lastSeenAt) return "UNKNOWN";
  const ageSeconds = (now.getTime() - machine.lastSeenAt.getTime()) / 1000;
  if (ageSeconds > staleAfterSeconds) return "OFFLINE";
  return (machine.lastReportedStatus as TelemetryStatus | null) ?? "UNKNOWN";
}

/**
 * Return a machine row with its derived `health` attached (and the underlying
 * telemetry fields normalized to their typed values). Keeps the existing row
 * fields intact so API responses are additive.
 */
export function withHealth<T extends HealthInput>(
  machine: T,
  now: Date = new Date(),
  staleAfterSeconds: number = DEFAULT_STALE_AFTER_SECONDS,
): T & { health: MachineHealth } {
  return { ...machine, health: deriveHealth(machine, now, staleAfterSeconds) };
}
