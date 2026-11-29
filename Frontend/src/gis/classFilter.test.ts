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
  it("keeps tile placeholders so MapLibre can fill them", () => {
    const u = filtered("/api/v1/farm-tiles/ndvi/{z}/{x}/{y}.png?v=1", ["#A50026"], ["#A50026", "#1A9850"]);
    expect(u).toBe("agsclass://a50026~1a9850-a50026/%2Fapi%2Fv1%2Ffarm-tiles%2Fndvi%2F{z}%2F{x}%2F{y}.png%3Fv%3D1");
    expect(filtered("https://sh/wms?A=1&BBOX={bbox-epsg-3857}", ["#A50026"])).toContain("BBOX%3D{bbox-epsg-3857}");
  });
  it("counts a drifted pixel for its nearest class, never a cloud", () => {
    const pal = ["#D73027", "#FC8D59", "#FEE08B", "#D9EF8B", "#1A9850"];
    // drifted orange (near #FC8D59), drifted yellow (near #FEE08B), cloud grey, exact green
    const px = new Uint8ClampedArray([0xf4, 0x92, 0x60, 255, 0xf8, 0xdc, 0x90, 255, 0xd0, 0xd5, 0xdd, 255, 0x1a, 0x98, 0x50, 255]);
    keepColors(px, ["#FC8D59", "#1A9850"], pal);
    expect([px[3], px[7], px[11], px[15]]).toEqual([255, 0, 0, 255]);
  });
});
