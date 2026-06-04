import { describe, expect, it } from "vitest";
import { computeSalesAnalytics, dayKey, type SaleRecord } from "@/lib/analytics";

const iso = (s: string) => new Date(s);

/** Three completed sales across two days, two products, two machines. */
const SALES: SaleRecord[] = [
  {
    machineId: "m1",
    productId: "cola",
    quantity: 2,
    totalCents: 400,
    occurredAt: iso("2026-06-01T10:00:00Z"),
    status: "COMPLETED",
  },
  {
    machineId: "m1",
    productId: "chips",
    quantity: 1,
    totalCents: 200,
    occurredAt: iso("2026-06-01T12:00:00Z"),
    status: "COMPLETED",
  },
  {
    machineId: "m2",
    productId: "cola",
    quantity: 3,
    totalCents: 600,
    occurredAt: iso("2026-06-03T09:00:00Z"),
    status: "COMPLETED",
  },
];

describe("computeSalesAnalytics", () => {
  it("rolls up totals across completed sales", () => {
    const a = computeSalesAnalytics(SALES);
    expect(a.totals.revenueCents).toBe(1200);
    expect(a.totals.units).toBe(6);
    expect(a.totals.transactions).toBe(3);
    expect(a.totals.averageOrderValueCents).toBe(400); // 1200 / 3
    expect(a.totals.excludedCount).toBe(0);
  });

  it("breaks revenue down by machine and product, sorted by revenue", () => {
    const a = computeSalesAnalytics(SALES);

    expect(a.byProduct.map((p) => p.productId)).toEqual(["cola", "chips"]);
    const cola = a.byProduct.find((p) => p.productId === "cola")!;
    expect(cola).toMatchObject({ revenueCents: 1000, units: 5, transactions: 2 });

    // m1 (400+200) and m2 (600) tie at 600c → alphabetical tiebreak.
    expect(a.byMachine.map((m) => m.machineId)).toEqual(["m1", "m2"]);
    const m1 = a.byMachine.find((m) => m.machineId === "m1")!;
    expect(m1).toMatchObject({ revenueCents: 600, units: 3, transactions: 2 });
  });

  it("buckets a daily time series by UTC day", () => {
    const a = computeSalesAnalytics(SALES);
    expect(a.byDay.map((d) => d.date)).toEqual(["2026-06-01", "2026-06-03"]);
    expect(a.byDay[0]).toMatchObject({ revenueCents: 600, units: 3, transactions: 2 });
    expect(a.byDay[1]).toMatchObject({ revenueCents: 600, units: 3, transactions: 1 });
  });

  it("ranks top sellers by units and decorates names", () => {
    const a = computeSalesAnalytics(SALES, {
      topN: 1,
      productNames: new Map([["cola", "Classic Cola"]]),
    });
    expect(a.topSellers).toHaveLength(1);
    expect(a.topSellers[0]).toMatchObject({
      productId: "cola",
      units: 5,
      productName: "Classic Cola",
    });
  });

  it("computes a demand signal over the day span (units/day)", () => {
    const a = computeSalesAnalytics(SALES);
    // Span 2026-06-01..2026-06-03 inclusive = 3 days; 6 units total.
    expect(a.demand.windowDays).toBe(3);
    expect(a.demand.overallUnitsPerDay).toBe(2);
    const cola = a.demand.byProduct.find((p) => p.productId === "cola")!;
    expect(cola.unitsPerDay).toBe(round2(5 / 3));
  });

  it("honours an explicit demand window", () => {
    const a = computeSalesAnalytics(SALES, { windowDays: 6 });
    expect(a.demand.windowDays).toBe(6);
    expect(a.demand.overallUnitsPerDay).toBe(1); // 6 units / 6 days
  });

  it("excludes non-completed sales from the aggregates but counts them", () => {
    const withFailures: SaleRecord[] = [
      ...SALES,
      {
        machineId: "m1",
        productId: "cola",
        quantity: 9,
        totalCents: 1800,
        occurredAt: iso("2026-06-02T00:00:00Z"),
        status: "FAILED",
      },
      {
        machineId: "m2",
        productId: "chips",
        quantity: 1,
        totalCents: 200,
        occurredAt: iso("2026-06-02T00:00:00Z"),
        status: "REFUNDED",
      },
    ];
    const a = computeSalesAnalytics(withFailures);
    expect(a.totals.revenueCents).toBe(1200); // unchanged
    expect(a.totals.units).toBe(6);
    expect(a.totals.excludedCount).toBe(2);
  });

  it("returns zeroed analytics for no sales", () => {
    const a = computeSalesAnalytics([]);
    expect(a.totals).toMatchObject({
      revenueCents: 0,
      units: 0,
      transactions: 0,
      averageOrderValueCents: 0,
    });
    expect(a.byProduct).toEqual([]);
    expect(a.demand.overallUnitsPerDay).toBe(0);
  });
});

describe("dayKey", () => {
  it("formats a UTC calendar day", () => {
    expect(dayKey(iso("2026-06-04T23:59:59Z"))).toBe("2026-06-04");
    expect(dayKey(iso("2026-06-04T00:00:00Z").getTime())).toBe("2026-06-04");
  });
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
