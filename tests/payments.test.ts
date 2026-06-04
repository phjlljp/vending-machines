import { beforeAll, describe, expect, it } from "vitest";

// Private in-memory DB for this run. Must be set before the client module is
// imported (it reads DATABASE_URL at import time).
process.env.DATABASE_URL = ":memory:";

import { StubPaymentProvider } from "@/lib/payments/stub";
import { createPaymentProvider, getPaymentProvider } from "@/lib/payments";
import { PaymentProviderError } from "@/lib/payments/types";

let productsRoute: typeof import("@/app/api/products/route");
let machinesRoute: typeof import("@/app/api/machines/route");
let slotsRoute: typeof import("@/app/api/inventory-slots/route");
let salesRoute: typeof import("@/app/api/sales/route");

const jsonReq = (method: string, body?: unknown, search?: string) =>
  new Request(`http://test/api${search ? `?${search}` : ""}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

async function call(res: Promise<Response> | Response) {
  const r = await res;
  return { status: r.status, body: (await r.json()) as { data?: any; error?: any } };
}

describe("StubPaymentProvider", () => {
  const stub = new StubPaymentProvider();

  it("approves a valid authorization with a synthetic reference", async () => {
    const auth = await stub.authorize({ amountCents: 200, currency: "USD", idempotencyKey: "k1" });
    expect(auth.outcome).toBe("APPROVED");
    expect(auth.provider).toBe("stub");
    expect(auth.reference).toMatch(/^stub_auth_/);
  });

  it("declines when metadata.simulate is 'decline' (no reference)", async () => {
    const auth = await stub.authorize({
      amountCents: 200,
      currency: "USD",
      idempotencyKey: "k2",
      metadata: { simulate: "decline" },
    });
    expect(auth.outcome).toBe("DECLINED");
    expect(auth.reference).toBeNull();
  });

  it("throws PaymentProviderError when metadata.simulate is 'error'", async () => {
    await expect(
      stub.authorize({
        amountCents: 200,
        currency: "USD",
        idempotencyKey: "k3",
        metadata: { simulate: "error" },
      }),
    ).rejects.toBeInstanceOf(PaymentProviderError);
  });

  it("rejects a non-positive amount", async () => {
    await expect(
      stub.authorize({ amountCents: 0, currency: "USD", idempotencyKey: "k4" }),
    ).rejects.toBeInstanceOf(PaymentProviderError);
  });

  it("captures, voids, and refunds a valid reference", async () => {
    const auth = await stub.authorize({ amountCents: 500, currency: "USD", idempotencyKey: "k5" });
    const ref = auth.reference!;
    const cap = await stub.capture({ reference: ref, amountCents: 500, idempotencyKey: "k5" });
    expect(cap.outcome).toBe("APPROVED");
    await expect(stub.void({ reference: ref, idempotencyKey: "k5" })).resolves.toBeUndefined();
    const refund = await stub.refund({ reference: ref, amountCents: 500, idempotencyKey: "k5" });
    expect(refund.reference).toMatch(/^stub_refund_/);
  });

  it("rejects an unknown reference on capture", async () => {
    await expect(
      stub.capture({ reference: "bogus", amountCents: 100, idempotencyKey: "k6" }),
    ).rejects.toBeInstanceOf(PaymentProviderError);
  });
});

describe("provider factory", () => {
  it("defaults to the stub provider", () => {
    expect(getPaymentProvider().name).toBe("stub");
  });

  it("fails fast for an unrecognized (gated) provider name", () => {
    expect(() => createPaymentProvider("stripe")).toThrow(/security review/i);
  });
});

describe("sales API: payment flow behind the interface", () => {
  let machineId: string;
  let slotId: string;

  beforeAll(async () => {
    const client = await import("@/db/client");
    const migrate = await import("@/db/migrate");
    migrate.applyMigrations(client.sqlite);

    productsRoute = await import("@/app/api/products/route");
    machinesRoute = await import("@/app/api/machines/route");
    slotsRoute = await import("@/app/api/inventory-slots/route");
    salesRoute = await import("@/app/api/sales/route");

    const m = await call(
      machinesRoute.POST(jsonReq("POST", { name: "Pay Machine", serialNumber: "SN-PAY-1" })),
    );
    machineId = m.body.data.id;
    const p = await call(
      productsRoute.POST(
        jsonReq("POST", { sku: "PAY-COLA", name: "Pay Cola", unitPriceCents: 250 }),
      ),
    );
    const slot = await call(
      slotsRoute.POST(
        jsonReq("POST", {
          machineId,
          code: "A1",
          productId: p.body.data.id,
          capacity: 20,
          quantity: 10,
        }),
      ),
    );
    slotId = slot.body.data.id;
  });

  it("charges a CARD sale end to end and records the provider + reference", async () => {
    const sale = await call(
      salesRoute.POST(jsonReq("POST", { machineId, slotId, quantity: 2, paymentMethod: "CARD" })),
    );
    expect(sale.status).toBe(201);
    expect(sale.body.data.sale).toMatchObject({
      status: "COMPLETED",
      paymentMethod: "CARD",
      totalCents: 500,
      paymentProvider: "stub",
    });
    expect(sale.body.data.sale.paymentRef).toMatch(/^stub_auth_/);
    expect(sale.body.data.slot.quantity).toBe(8); // 10 → 8
  });

  it("returns 402 and records a FAILED row (no inventory change) on decline", async () => {
    const declined = await call(
      salesRoute.POST(
        jsonReq("POST", {
          machineId,
          slotId,
          quantity: 1,
          paymentMethod: "CARD",
          payment: { simulate: "decline" },
        }),
      ),
    );
    expect(declined.status).toBe(402);
    expect(declined.body.error.details.sale.status).toBe("FAILED");
    expect(declined.body.error.details.sale.paymentRef).toBeNull();

    // Inventory unchanged from the previous test (8).
    const slot = await call(slotsRoute.GET(jsonReq("GET", undefined, `machineId=${machineId}`)));
    const row = slot.body.data.find((s: any) => s.id === slotId);
    expect(row.quantity).toBe(8);
  });

  it("returns 502 and records FAILED on a provider/gateway error", async () => {
    const errored = await call(
      salesRoute.POST(
        jsonReq("POST", {
          machineId,
          slotId,
          quantity: 1,
          paymentMethod: "CARD",
          payment: { simulate: "error" },
        }),
      ),
    );
    expect(errored.status).toBe(502);
    expect(errored.body.error.details.sale.status).toBe("FAILED");
  });

  it("does not invoke the provider for a CASH sale (no provider ref)", async () => {
    const cash = await call(
      salesRoute.POST(jsonReq("POST", { machineId, slotId, quantity: 1, paymentMethod: "CASH" })),
    );
    expect(cash.status).toBe(201);
    expect(cash.body.data.sale).toMatchObject({ status: "COMPLETED", paymentProvider: null });
    expect(cash.body.data.sale.paymentRef).toBeNull();
    expect(cash.body.data.slot.quantity).toBe(7); // 8 → 7
  });

  it("rejects a CARD oversell before charging (409)", async () => {
    const oversell = await call(
      salesRoute.POST(jsonReq("POST", { machineId, slotId, quantity: 999, paymentMethod: "CARD" })),
    );
    expect(oversell.status).toBe(409);
  });
});
