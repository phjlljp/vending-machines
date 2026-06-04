import { StubPaymentProvider } from "./stub";
import type { PaymentProvider } from "./types";

export * from "./types";
export { StubPaymentProvider } from "./stub";

/**
 * Payment-provider selection.
 *
 * The active provider is chosen by the `PAYMENTS_PROVIDER` environment variable
 * (default `"stub"`). Provider secrets/keys are always read from the
 * environment inside the provider implementation — never hard-coded here.
 *
 * GATING (VEN-8): only the sandbox `stub` provider ships today. Wiring a real,
 * real-money provider requires a Security Engineer review and CEO sign-off
 * before it is enabled (payments + PII is a one-way door). Until such a provider
 * is implemented and cleared, an unrecognized `PAYMENTS_PROVIDER` fails fast at
 * startup rather than silently falling back to the stub in production.
 */

const STUB_NAMES = new Set(["stub", "sandbox", "test"]);

let cached: { name: string; provider: PaymentProvider } | undefined;

/** Build a provider by name. Exported for tests; most callers use `getPaymentProvider`. */
export function createPaymentProvider(name: string): PaymentProvider {
  if (STUB_NAMES.has(name)) {
    return new StubPaymentProvider();
  }
  throw new Error(
    `Unsupported PAYMENTS_PROVIDER "${name}". Only the sandbox "stub" provider is available. ` +
      `Enabling a real-money provider requires security review and CEO sign-off (see VEN-8).`,
  );
}

/**
 * The process-wide payment provider, memoized per `PAYMENTS_PROVIDER` value so
 * a test that changes the env between cases still gets the right provider.
 */
export function getPaymentProvider(): PaymentProvider {
  const name = (process.env.PAYMENTS_PROVIDER ?? "stub").trim().toLowerCase();
  if (cached?.name !== name) {
    cached = { name, provider: createPaymentProvider(name) };
  }
  return cached.provider;
}
