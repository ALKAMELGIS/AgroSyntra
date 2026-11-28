import { describe, expect, it } from "vitest";
import STANDARD from "./index-classes.json";
import { ALL_INDICES, classOf, indexClasses, indexPaletteLabel, indexRampCss, indexStops, INDEX_INFO } from "./indices";

const pal = (STANDARD as unknown as { palettes: Record<string, { colors: string[] }> }).palettes;

describe("ColorBrewer classes", () => {
  it("every index has a ColorBrewer palette and equal classes over its range", () => {
    for (const ix of ALL_INDICES) {
      const cl = indexClasses(ix);
      expect(cl, ix).not.toBeNull();
      const name = indexPaletteLabel(ix).match(/^ColorBrewer (\w+)/)?.[1];
      expect(name && pal[name], ix).toBeTruthy();
      const colors = /reversed/.test(indexPaletteLabel(ix)) ? [...pal[name!].colors].reverse() : pal[name!].colors;
      expect(cl!.map((c) => c.color)).toEqual(colors);
      const [lo, hi] = INDEX_INFO[ix].range.map(Number);
      cl!.slice(1).forEach((c, i) => expect(c.lo!).toBeCloseTo(lo + ((hi - lo) * (i + 1)) / cl!.length, 5));
    }
  });
  it("a value takes palette[min(n − 1, floor(t·n))]", () => {
    const rdylgn = pal.RdYlGn.colors;
    for (const v of [-0.5, 0, 0.05, 0.1, 0.35, 0.999, 1, 2]) {
      const t = Math.max(0, Math.min(1, v));
      expect(classOf("ndvi", v)!.color).toBe(rdylgn[Math.min(9, Math.floor(t * 10))]);
    }
  });
  it("legends have exactly n segments in the palette's colours", () => {
    const cases: [string, string, number][] = [["ndvi", "RdYlGn", 10], ["ndre", "YlGn", 9], ["ndmi", "BrBG", 10], ["ndwi", "Blues", 9], ["bsi", "YlOrBr", 9],
      ["si", "YlOrRd", 9], ["psri", "RdPu", 9], ["msi", "BrBG", 10], ["lai", "YlGn", 9]];
    for (const [ix, p, n] of cases) {
      const css = indexRampCss(ix as never);
      expect(indexPaletteLabel(ix as never)).toContain(`ColorBrewer ${p}`);
      expect((css.match(/#[0-9A-F]{6}/gi) ?? []).length).toBe(n * 1); // one hard-stop band per class
      expect(indexStops(ix as never, 0, 1, true).length).toBe(2 * n);
    }
    expect(indexPaletteLabel("msi")).toBe("ColorBrewer BrBG (reversed) · 10 classes");
  });
});
