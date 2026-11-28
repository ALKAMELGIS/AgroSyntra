import { describe, expect, it } from "vitest";
import { filtered, filterKey, keepColors } from "./classFilter";

describe("class filter", () => {
  it("keeps only the chosen class colours", () => {
    const px = new Uint8ClampedArray([0xd7, 0x30, 0x27, 255, 0x1a, 0x98, 0x50, 255, 0x1b, 0x97, 0x51, 255, 0xd0, 0xd5, 0xdd, 235, 0, 0, 0, 0]);
    keepColors(px, ["#1A9850"]);
    expect([px[3], px[7], px[11], px[15], px[19]]).toEqual([0, 255, 255, 0, 0]); // other class, the class, ±1 blend, cloud, outside
  });
  it("wraps URLs only while a class is chosen, one key per set of colours", () => {
    expect(filtered("blob:x", [])).toBe("blob:x");
    expect(filtered("/api/v1/fields/a/tiles/1/2/3.png?x=1", ["#A50026"])).toBe("agsclass://a50026/%2Fapi%2Fv1%2Ffields%2Fa%2Ftiles%2F1%2F2%2F3.png%3Fx%3D1");
    expect(filterKey(["#B", "#A"])).toBe(filterKey(["#A", "#B"]));
  });
});
