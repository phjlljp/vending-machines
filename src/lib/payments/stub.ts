import { randomUUID } from "node:crypto";
import {
  PaymentProviderError,
  type AuthorizeRequest,
  type AuthorizeResult,
  type CaptureRequest,
  type CaptureResult,
  type PaymentProvider,
  type RefundRequest,
  type RefundResult,
  type VoidRequest,
} from "./types";

/**
 * Sandbox payment provider — approves everything by default, holds no real
 * money, and needs no API keys. It exists so the whole sales→payment→capture
 * flow can run end to end in dev, CI, and tests without a real gateway.
 *
 * Deterministic test hooks via `metadata.simulate` (passed through from the
 * sale request) let callers exercise the unhappy paths without special amounts:
 *
 *   - "decline" → `authorize` returns a `DECLINED` outcome (no charge).
 *   - "error"   → `authorize` throws `PaymentProviderError` (gateway failure).
 *
 * Anything else (or absent) authorizes and captures cleanly. References are
 * UUID-based and prefixed so they're obviously synthetic in logs/data.
 */
export class StubPaymentProvider implements PaymentProvider {
  readonly name = "stub";

  async authorize(req: AuthorizeRequest): Promise<AuthorizeResult> {
    this.assertAmount(req.amountCents, req.currency);

    const simulate = req.metadata?.simulate;
    if (simulate === "error") {
      throw new PaymentProviderError("Simulated gateway failure", this.name);
    }
    if (simulate === "decline") {
      return {
        outcome: "DECLINED",
        provider: this.name,
        reference: null,
        message: "Card declined (simulated)",
      };
    }

    return {
      outcome: "APPROVED",
      provider: this.name,
      reference: `stub_auth_${randomUUID()}`,
    };
  }

  async capture(req: CaptureRequest): Promise<CaptureResult> {
    this.assertReference(req.reference, "stub_auth_");
    this.assertAmount(req.amountCents, "USD");
    return { outcome: "APPROVED", provider: this.name, reference: req.reference };
  }

  async void(req: VoidRequest): Promise<void> {
    this.assertReference(req.reference, "stub_auth_");
  }

  async refund(req: RefundRequest): Promise<RefundResult> {
    this.assertReference(req.reference, "stub_auth_");
    this.assertAmount(req.amountCents, "USD");
    return { outcome: "APPROVED", provider: this.name, reference: `stub_refund_${randomUUID()}` };
  }

  private assertAmount(amountCents: number, currency: string): void {
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new PaymentProviderError(`Invalid charge amount: ${amountCents}`, this.name);
    }
    if (!currency) {
      throw new PaymentProviderError("Missing currency", this.name);
    }
  }

  private assertReference(reference: string, prefix: string): void {
    if (!reference || !reference.startsWith(prefix)) {
      throw new PaymentProviderError(`Unknown transaction reference: ${reference}`, this.name);
    }
  }
}
