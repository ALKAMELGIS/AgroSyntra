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
    const rdylgn = pal.RdYlGn5.colors;
    for (const v of [-0.5, 0, 0.05, 0.1, 0.35, 0.999, 1, 2]) {
      const t = Math.max(0, Math.min(1, v));
      expect(classOf("ndvi", v)!.color).toBe(rdylgn[Math.min(4, Math.floor(t * 5))]);
    }
  });
  it("legends have exactly n segments in the palette's colours", () => {
    // five clear classes per index, each family in its own colours
    const cases: [string, string, number][] = [["ndvi", "RdYlGn5", 5], ["ndre", "YlGn5", 5], ["ndmi", "BrBG5", 5], ["ndwi", "Blues5", 5], ["bsi", "YlOrBr5", 5],
      ["si", "YlOrRd5", 5], ["psri", "RdPu5", 5], ["msi", "BrBG5", 5], ["lai", "YlGn5", 5]];
    for (const [ix, p, n] of cases) {
      const css = indexRampCss(ix as never);
      expect(indexPaletteLabel(ix as never)).toContain(`ColorBrewer ${p}`);
      expect((css.match(/#[0-9A-F]{6}/gi) ?? []).length).toBe(n * 1); // one hard-stop band per class
      expect(indexStops(ix as never, 0, 1, true).length).toBe(2 * n);
    }
    expect(indexPaletteLabel("msi")).toBe("ColorBrewer BrBG5 (reversed) · 5 classes");
  });
});
