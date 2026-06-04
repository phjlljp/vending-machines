/**
 * Money helpers. We store all monetary values as integer cents to avoid
 * floating-point rounding bugs, and format only at the presentation edge.
 */

/** Format integer cents as a localized currency string, e.g. 150 -> "$1.50". */
export function formatCents(cents: number, currency = "USD", locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

/** Total for a line item, in integer cents. */
export function lineTotalCents(unitPriceCents: number, quantity: number): number {
  return unitPriceCents * quantity;
}
