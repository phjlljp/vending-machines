import { beforeAll, describe, expect, it } from "vitest";

// Private in-memory database for this test run. Must be set before the client
// module is imported, since it reads DATABASE_URL at import time.
process.env.DATABASE_URL = ":memory:";

import { deriveHealth, withHealth, DEFAULT_STALE_AFTER_SECONDS } from "@/lib/health";

let machinesRoute: typeof import("@/app/api/machines/route");
let machineItem: typeof import("@/app/api/machines/[id]/route");
let slotsRoute: typeof import("@/app/api/inventory-slots/route");
let telemetryRoute: typeof import("@/app/api/machines/[id]/telemetry/route");

const jsonReq = (method: string, body?: unknown, search?: string) =>
  new Request(`http://test/api${search ? `?${search}` : ""}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function call(res: Promise<Response> | Response) {
  const r = await res;
  return { status: r.status, body: (await r.json()) as { data?: any; error?: any } };
}

beforeAll(async () => {
  const client = await import("@/db/client");
  const migrate = await import("@/db/migrate");
  migrate.applyMigrations(client.sqlite);

  machinesRoute = await import("@/app/api/machines/route");
  machineItem = await import("@/app/api/machines/[id]/route");
  slotsRoute = await import("@/app/api/inventory-slots/route");
  telemetryRoute = await import("@/app/api/machines/[id]/telemetry/route");
});

describe("deriveHealth (status derivation)", () => {
  const now = new Date("2026-06-04T12:00:00Z");

  it("is UNKNOWN when the machine has never reported", () => {
    expect(deriveHealth({ lastSeenAt: null, lastReportedStatus: null }, now)).toBe("UNKNOWN");
  });

  it("uses the last reported status within the staleness window", () => {
    const lastSeenAt = new Date(now.getTime() - 60_000); // 1 min ago
    expect(deriveHealth({ lastSeenAt, lastReportedStatus: "ONLINE" }, now)).toBe("ONLINE");
    expect(deriveHealth({ lastSeenAt, lastReportedStatus: "ERROR" }, now)).toBe("ERROR");
  });

  it("treats a machine that went silent as OFFLINE regardless of last status", () => {
    const lastSeenAt = new Date(now.getTime() - (DEFAULT_STALE_AFTER_SECONDS + 60) * 1000);
    expect(deriveHealth({ lastSeenAt, lastReportedStatus: "ONLINE" }, now)).toBe("OFFLINE");
  });

  it("respects a custom staleness threshold", () => {
    const lastSeenAt = new Date(now.getTime() - 30_000); // 30s ago
    expect(deriveHealth({ lastSeenAt, lastReportedStatus: "ONLINE" }, now, 10)).toBe("OFFLINE");
    expect(deriveHealth({ lastSeenAt, lastReportedStatus: "ONLINE" }, now, 60)).toBe("ONLINE");
  });

  it("withHealth attaches the derived field without dropping row data", () => {
    const row = { id: "m1", lastSeenAt: null, lastReportedStatus: null } as any;
    const out = withHealth(row, now);
    expect(out.id).toBe("m1");
    expect(out.health).toBe("UNKNOWN");
  });
});

describe("telemetry ingestion API", () => {
  let machineId: string;
  let slotA1: string;

  beforeAll(async () => {
    const m = await call(
      machinesRoute.POST(jsonReq("POST", { name: "Telemetry Machine", serialNumber: "SN-TEL-1" })),
    );
    machineId = m.body.data.id;
    // A new machine has no telemetry yet → UNKNOWN health.
    expect(m.body.data.status).toBe("OFFLINE"); // operator lifecycle default

    const a1 = await call(
      slotsRoute.POST(jsonReq("POST", { machineId, code: "A1", capacity: 10, quantity: 2 })),
    );
    slotA1 = a1.body.data.id;
    await call(
      slotsRoute.POST(jsonReq("POST", { machineId, code: "A2", capacity: 5, quantity: 5 })),
    );
  });

  it("starts UNKNOWN until the machine reports", async () => {
    const read = await call(machineItem.GET(jsonReq("GET"), ctx(machineId)));
    expect(read.body.data.health).toBe("UNKNOWN");
    expect(read.body.data.lastSeenAt).toBeNull();
  });

  // Recent, strictly-increasing report times so history ordering is
  // deterministic and all reports stay within the staleness window.
  const onlineAt = new Date(Date.now() - 5000).toISOString();
  const errorAt = new Date(Date.now() - 3000).toISOString();

  it("ingests a heartbeat: updates health, last-seen, and stock", async () => {
    const post = await call(
      telemetryRoute.POST(
        jsonReq("POST", {
          status: "ONLINE",
          reportedAt: onlineAt,
          stock: [
            { code: "A1", quantity: 9 },
            { code: "A2", quantity: 99 }, // exceeds capacity 5 → clamped
            { code: "Z9", quantity: 1 }, // unknown slot → skipped
          ],
        }),
        ctx(machineId),
      ),
    );
    expect(post.status).toBe(201);
    expect(post.body.data.event.status).toBe("ONLINE");
    expect(post.body.data.machine.health).toBe("ONLINE");
    expect(post.body.data.machine.lastReportedStatus).toBe("ONLINE");
    expect(post.body.data.machine.lastSeenAt).toBeTruthy();

    const summary = post.body.data.stock;
    expect(summary.applied).toEqual(
      expect.arrayContaining([
        { code: "A1", quantity: 9, clamped: false },
        { code: "A2", quantity: 5, clamped: true },
      ]),
    );
    expect(summary.skipped).toEqual([{ code: "Z9", reason: expect.any(String) }]);

    // Stock is reflected on the machine record's slots and queryable.
    const read = await call(machineItem.GET(jsonReq("GET"), ctx(machineId)));
    expect(read.body.data.health).toBe("ONLINE");
    const a1 = read.body.data.slots.find((s: any) => s.id === slotA1);
    expect(a1.quantity).toBe(9);
    const a2 = read.body.data.slots.find((s: any) => s.code === "A2");
    expect(a2.quantity).toBe(5); // clamped to capacity
  });

  it("records an ERROR report with error context", async () => {
    const post = await call(
      telemetryRoute.POST(
        jsonReq("POST", {
          status: "ERROR",
          errorCode: "E_COIN_JAM",
          message: "coin jam",
          reportedAt: errorAt,
        }),
        ctx(machineId),
      ),
    );
    expect(post.status).toBe(201);
    expect(post.body.data.machine.health).toBe("ERROR");
    expect(post.body.data.event.errorCode).toBe("E_COIN_JAM");
  });

  it("exposes telemetry history newest-first and filters by status", async () => {
    const all = await call(telemetryRoute.GET(jsonReq("GET"), ctx(machineId)));
    expect(all.body.data.length).toBeGreaterThanOrEqual(2);
    // Newest first: most recent report (ERROR) leads.
    expect(all.body.data[0].status).toBe("ERROR");

    const errs = await call(
      telemetryRoute.GET(jsonReq("GET", undefined, "status=ERROR"), ctx(machineId)),
    );
    expect(errs.body.data.every((e: any) => e.status === "ERROR")).toBe(true);
  });

  it("filters the fleet list by derived health", async () => {
    const list = await call(machinesRoute.GET(jsonReq("GET", undefined, "health=ERROR")));
    expect(list.body.data.some((m: any) => m.id === machineId)).toBe(true);
    expect(list.body.data.every((m: any) => m.health === "ERROR")).toBe(true);
  });

  it("rejects an invalid telemetry status and unknown machine", async () => {
    const bad = await call(
      telemetryRoute.POST(jsonReq("POST", { status: "EXPLODED" }), ctx(machineId)),
    );
    expect(bad.status).toBe(400);

    const missing = await call(
      telemetryRoute.POST(jsonReq("POST", { status: "ONLINE" }), ctx("no-such-machine")),
    );
    expect(missing.status).toBe(404);
  });

  it("does not roll back last-seen for an out-of-order (older) report", async () => {
    const before = await call(machineItem.GET(jsonReq("GET"), ctx(machineId)));
    const beforeSeen = before.body.data.lastSeenAt;
    const beforeStatus = before.body.data.lastReportedStatus;

    // A delayed heartbeat from a year ago should be stored but not regress the rollup.
    const post = await call(
      telemetryRoute.POST(
        jsonReq("POST", { status: "OFFLINE", reportedAt: "2025-01-01T00:00:00Z" }),
        ctx(machineId),
      ),
    );
    expect(post.status).toBe(201);

    const after = await call(machineItem.GET(jsonReq("GET"), ctx(machineId)));
    expect(after.body.data.lastSeenAt).toBe(beforeSeen);
    expect(after.body.data.lastReportedStatus).toBe(beforeStatus);
  });
});
