/**
 * Payment-provider abstraction (M3).
 *
 * Cashless payments go through a single `PaymentProvider` interface so the rest
 * of the platform (the sales flow, refunds, reconciliation) is written once,
 * against the interface, and never against a specific gateway. Swapping the
 * sandbox stub for a real provider (Stripe, Adyen, a hardware reader's gateway,
 * …) is a new implementation of this interface plus a config change — not a
 * rewrite of the sales code.
 *
 * The model is the standard two-phase card flow used by unattended retail:
 *
 *   authorize → (vend the product) → capture        // happy path
 *   authorize → (vend failed)       → void          // release the hold
 *   ...later                        → refund        // give money back
 *
 * Amounts are always **integer cents** + an ISO-4217 `currency`, matching the
 * rest of the codebase (`lib/money.ts`). Providers receive an `idempotencyKey`
 * so a retried request never double-charges. `metadata` carries only opaque,
 * non-PII tracing context (ids); **no PAN / cardholder data ever crosses this
 * interface** — that stays inside the provider / payment terminal.
 */

/** Outcome of a provider operation. `DECLINED` is a normal business result. */
export type PaymentOutcome = "APPROVED" | "DECLINED";

export interface MoneyArgs {
  /** Amount in integer cents (must be > 0). */
  amountCents: number;
  /** ISO-4217 currency code, e.g. "USD". */
  currency: string;
}

export interface AuthorizeRequest extends MoneyArgs {
  /** Caller-supplied key; retries with the same key must not double-charge. */
  idempotencyKey: string;
  /** Opaque, non-PII tracing context (machineId, slotId, …). */
  metadata?: Record<string, string>;
}

export interface AuthorizeResult {
  outcome: PaymentOutcome;
  /** Provider name that handled the request (e.g. "stub"). */
  provider: string;
  /** Provider's authorization reference; `null` when declined. */
  reference: string | null;
  /** Human-readable detail, primarily a decline reason. */
  message?: string;
}

export interface CaptureRequest {
  /** The reference returned by a successful `authorize`. */
  reference: string;
  /** Amount to capture (≤ authorized), in integer cents. */
  amountCents: number;
  idempotencyKey: string;
}

export interface CaptureResult {
  outcome: PaymentOutcome;
  provider: string;
  /** The capture/charge reference (typically the authorization reference). */
  reference: string;
  message?: string;
}

export interface VoidRequest {
  reference: string;
  idempotencyKey: string;
}

export interface RefundRequest {
  /** The captured charge's reference. */
  reference: string;
  /** Amount to refund (≤ captured), in integer cents. */
  amountCents: number;
  idempotencyKey: string;
}

export interface RefundResult {
  outcome: PaymentOutcome;
  provider: string;
  reference: string;
  message?: string;
}

/**
 * A cashless payment gateway. Implementations are stateless from the platform's
 * point of view: the only durable handle to a transaction is the `reference`
 * string, which we persist on the sale (`sales_transactions.payment_ref`).
 */
export interface PaymentProvider {
  /** Stable provider identifier persisted on the sale, e.g. "stub". */
  readonly name: string;
  /** Place a hold for `amountCents`. */
  authorize(req: AuthorizeRequest): Promise<AuthorizeResult>;
  /** Capture a previously authorized amount on a successful vend. */
  capture(req: CaptureRequest): Promise<CaptureResult>;
  /** Release an authorization that will not be captured (vend failed). */
  void(req: VoidRequest): Promise<void>;
  /** Refund a captured charge. */
  refund(req: RefundRequest): Promise<RefundResult>;
}

/**
 * Thrown for a provider/transport failure (network, gateway 5xx, malformed
 * request) — distinct from a `DECLINED` outcome, which is a normal result.
 * The sales route maps this to a `502` so a flaky gateway never looks like a
 * clean decline.
 */
export class PaymentProviderError extends Error {
  constructor(
    message: string,
    readonly provider: string,
  ) {
    super(message);
    this.name = "PaymentProviderError";
  }
}
