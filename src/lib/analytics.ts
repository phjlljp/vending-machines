/**
 * Sales analytics — pure aggregation over recorded transactions.
 *
 * Like `lib/restock.ts` and `lib/health.ts`, this module has no DB and no
 * `Date.now()`: it takes a list of sale records and produces revenue rollups,
 * top sellers, a daily time series, and a basic demand signal. Keeping it pure
 * makes the maths trivially testable and lets the API and dashboard share one
 * implementation.
 *
 * ## What counts
 *
 * Only `COMPLETED` transactions contribute to revenue, units, and demand:
 * `FAILED` sales never moved inventory or money, and `REFUNDED` sales are
 * treated as reversed. Non-completed records passed in are ignored by the
 * aggregates (their count is still reported under `totals.excludedCount`).
 *
 * Money is integer cents throughout (see `lib/money.ts`); time buckets are UTC
 * calendar days (`YYYY-MM-DD`) to stay deterministic across environments.
 */

const DAY_MS = 86_400_000;
const COMPLETED = "COMPLETED";

/** Minimal sale shape the maths needs (compatible with the Drizzle row type). */
export interface SaleRecord {
  machineId: string;
  productId: string | null;
  quantity: number;
  totalCents: number;
  /** Accepts a Date, epoch-millis, or ISO string (JSON-friendly). */
  occurredAt: Date | number | string;
  /** "COMPLETED" | "FAILED" | "REFUNDED" */
  status: string;
}

export interface AnalyticsOptions {
  /** How many products to include in `topSellers` (by units). Default 5. */
  topN?: number;
  /**
   * Window length in days used for the demand signal (units/day). When omitted
   * it is derived from the span between the first and last completed sale.
   */
  windowDays?: number;
  /** Optional id→name maps to decorate the output for display. */
  productNames?: Map<string, string>;
  machineNames?: Map<string, string>;
}

export interface RevenueBucket {
  revenueCents: number;
  units: number;
  transactions: number;
}

export interface MachineRevenue extends RevenueBucket {
  machineId: string;
  machineName: string | null;
}

export interface ProductRevenue extends RevenueBucket {
  productId: string;
  productName: string | null;
}

export interface DayRevenue extends RevenueBucket {
  /** UTC calendar day, `YYYY-MM-DD`. */
  date: string;
}

export interface TopSeller {
  productId: string;
  productName: string | null;
  units: number;
  revenueCents: number;
}

export interface ProductDemand {
  productId: string;
  productName: string | null;
  units: number;
  /** Average units sold per day across the window. */
  unitsPerDay: number;
}

export interface SalesAnalytics {
  totals: {
    revenueCents: number;
    units: number;
    transactions: number;
    /** Mean revenue per completed transaction, in cents (0 when none). */
    averageOrderValueCents: number;
    /** Non-completed records that were excluded from the aggregates. */
    excludedCount: number;
  };
  byMachine: MachineRevenue[];
  byProduct: ProductRevenue[];
  byDay: DayRevenue[];
  topSellers: TopSeller[];
  demand: {
    windowDays: number;
    overallUnitsPerDay: number;
    byProduct: ProductDemand[];
  };
}

function toDate(value: Date | number | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** UTC calendar-day key, e.g. `2026-06-04`. */
export function dayKey(value: Date | number | string): string {
  return toDate(value).toISOString().slice(0, 10);
}

function emptyBucket(): RevenueBucket {
  return { revenueCents: 0, units: 0, transactions: 0 };
}

function addToBucket(bucket: RevenueBucket, sale: SaleRecord): void {
  bucket.revenueCents += sale.totalCents;
  bucket.units += sale.quantity;
  bucket.transactions += 1;
}

/**
 * Whole-day span (inclusive) between the earliest and latest completed sale.
 * One sale, or several on the same day, spans a single day. Used as the
 * denominator for the demand signal when no explicit window is given.
 */
function deriveWindowDays(completed: SaleRecord[]): number {
  if (completed.length === 0) return 0;
  let min = Infinity;
  let max = -Infinity;
  for (const sale of completed) {
    const ms = toDate(sale.occurredAt).getTime();
    if (ms < min) min = ms;
    if (ms > max) max = ms;
  }
  const minDay = Math.floor(min / DAY_MS);
  const maxDay = Math.floor(max / DAY_MS);
  return maxDay - minDay + 1;
}

/** Aggregate sale records into the dashboard's sales-analytics shape. */
export function computeSalesAnalytics(
  records: SaleRecord[],
  options: AnalyticsOptions = {},
): SalesAnalytics {
  const topN = options.topN ?? 5;
  const productNames = options.productNames;
  const machineNames = options.machineNames;

  const completed = records.filter((r) => r.status === COMPLETED);
  const excludedCount = records.length - completed.length;

  const machineBuckets = new Map<string, RevenueBucket>();
  const productBuckets = new Map<string, RevenueBucket>();
  const dayBuckets = new Map<string, RevenueBucket>();

  let revenueCents = 0;
  let units = 0;

  for (const sale of completed) {
    revenueCents += sale.totalCents;
    units += sale.quantity;

    const m = machineBuckets.get(sale.machineId) ?? emptyBucket();
    addToBucket(m, sale);
    machineBuckets.set(sale.machineId, m);

    if (sale.productId) {
      const p = productBuckets.get(sale.productId) ?? emptyBucket();
      addToBucket(p, sale);
      productBuckets.set(sale.productId, p);
    }

    const key = dayKey(sale.occurredAt);
    const d = dayBuckets.get(key) ?? emptyBucket();
    addToBucket(d, sale);
    dayBuckets.set(key, d);
  }

  const transactions = completed.length;

  const byMachine: MachineRevenue[] = [...machineBuckets.entries()]
    .map(([machineId, b]) => ({
      machineId,
      machineName: machineNames?.get(machineId) ?? null,
      ...b,
    }))
    .sort((a, b) => b.revenueCents - a.revenueCents || a.machineId.localeCompare(b.machineId));

  const byProduct: ProductRevenue[] = [...productBuckets.entries()]
    .map(([productId, b]) => ({
      productId,
      productName: productNames?.get(productId) ?? null,
      ...b,
    }))
    .sort((a, b) => b.revenueCents - a.revenueCents || a.productId.localeCompare(b.productId));

  const byDay: DayRevenue[] = [...dayBuckets.entries()]
    .map(([date, b]) => ({ date, ...b }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const topSellers: TopSeller[] = [...productBuckets.entries()]
    .map(([productId, b]) => ({
      productId,
      productName: productNames?.get(productId) ?? null,
      units: b.units,
      revenueCents: b.revenueCents,
    }))
    .sort((a, b) => b.units - a.units || b.revenueCents - a.revenueCents)
    .slice(0, Math.max(0, topN));

  const windowDays = options.windowDays ?? deriveWindowDays(completed);
  const safeWindow = Math.max(1, windowDays);
  const demandByProduct: ProductDemand[] = byProduct
    .map((p) => ({
      productId: p.productId,
      productName: p.productName,
      units: p.units,
      unitsPerDay: round2(p.units / safeWindow),
    }))
    .sort((a, b) => b.unitsPerDay - a.unitsPerDay);

  return {
    totals: {
      revenueCents,
      units,
      transactions,
      averageOrderValueCents: transactions ? Math.round(revenueCents / transactions) : 0,
      excludedCount,
    },
    byMachine,
    byProduct,
    byDay,
    topSellers,
    demand: {
      windowDays,
      overallUnitsPerDay: round2(units / safeWindow),
      byProduct: demandByProduct,
    },
  };
}

/** Round to two decimals to keep demand rates tidy over JSON. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
