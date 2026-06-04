import { describe, expect, it } from "vitest";
import { formatCents, lineTotalCents } from "@/lib/money";

describe("money helpers", () => {
  it("formats integer cents as USD", () => {
    expect(formatCents(150)).toBe("$1.50");
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(99999)).toBe("$999.99");
  });

  it("computes a line total in cents", () => {
    expect(lineTotalCents(200, 3)).toBe(600);
    expect(lineTotalCents(150, 0)).toBe(0);
  });
});
