import { describe, expect, it } from "vitest";
import { money, ndviColor, thumbPath } from "./format";

describe("format", () => {
  it("formats money from cents", () => {
    expect(money(1900, "USD")).toContain("19");
  });
  it("draws a closed thumbnail path inside the box", () => {
    const p = thumbPath({ type: "MultiPolygon", coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]] }, 40, 4);
    expect(p.startsWith("M")).toBe(true);
    expect(p.endsWith("Z")).toBe(true);
    const nums = p.match(/[\d.]+/g)!.map(Number);
    expect(Math.max(...nums)).toBeLessThanOrEqual(36.01);
    expect(Math.min(...nums)).toBeGreaterThanOrEqual(3.99);
  });
  it("maps NDVI to ramp colours", () => {
    expect(ndviColor(null)).toBe("#C3CAD4");
    expect(ndviColor(0.85)).toBe("#0B7036");
    expect(ndviColor(0.05)).toBe("#A31A1A");
  });
});
