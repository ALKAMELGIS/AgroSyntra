import { describe, expect, it } from "vitest";
import { classColor, rxColor } from "./RxEditor";

const lum = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };

describe("prescription zone colours", () => {
  it.each([3, 5, 7])("%i zones go from light (low) to dark (high), all different", (n) => {
    const c = Array.from({ length: n }, (_, i) => classColor(i + 1, n));
    expect(new Set(c).size).toBe(n);
    for (let i = 1; i < n; i++) expect(lum(c[i])).toBeLessThan(lum(c[i - 1]));
  });
  it("rates not entered yet still show the zones graduated", () => {
    expect(new Set([1, 2, 3].map((z) => rxColor(z, 3, 0, 0, 0))).size).toBe(3);
  });
  it("different rates colour by rate: more product is darker", () => {
    expect(lum(rxColor(1, 3, 200, 100, 200))).toBeLessThan(lum(rxColor(3, 3, 100, 100, 200)));
  });
});
