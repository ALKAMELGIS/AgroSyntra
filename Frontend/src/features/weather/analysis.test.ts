import { describe, expect, it } from "vitest";
import { analyse, compass, dominantWind } from "./analysis";
import type { Place } from "./openMeteo";

/** A place with 49 hours (now = hour 24), every hour given by `f(hour)`. */
function place(lon: number, lat: number, f: (h: number) => Partial<{ t: number; rain: number; wind: number; dir: number; gust: number; pressure: number; cape: number; code: number }>): Place {
  const hs = Array.from({ length: 49 }, (_, h) => ({ t: 30, rain: 0, wind: 10, dir: 0, gust: 20, pressure: 1010, cape: 0, code: 0, ...f(h) }));
  const now = hs[24];
  return {
    lon, lat, utcOffset: 0, nowIndex: 24,
    current: { time: 24 * 3600, t: now.t, feels: now.t, rh: 40, rain: now.rain, code: now.code, cloud: 10, wind: now.wind, dir: now.dir, gust: now.gust, isDay: true, pressure: now.pressure },
    hourly: { time: hs.map((_, h) => h * 3600), t: hs.map((x) => x.t), feels: hs.map((x) => x.t), rh: hs.map(() => 40), rain: hs.map((x) => x.rain), prob: [], code: hs.map((x) => x.code), cloud: hs.map(() => 10),
      wind: hs.map((x) => x.wind), dir: hs.map((x) => x.dir), gust: hs.map((x) => x.gust), et0: hs.map(() => 0.2), pressure: hs.map((x) => x.pressure), cape: hs.map((x) => x.cape) },
    daily: { time: [], code: [], tmax: [], tmin: [], rain: [], prob: [], et0: [] },
  };
}

describe("weather analysis", () => {
  it("the dominant wind is the vector mean: opposite winds cancel, a steady one keeps its direction", () => {
    expect(dominantWind([{ speed: 10, from: 0 }, { speed: 10, from: 180 }])!.steadiness).toBeCloseTo(0, 6);
    const d = dominantWind([{ speed: 20, from: 90 }, { speed: 20, from: 90 }])!;
    expect(d.from).toBe(90); expect(d.speed).toBeCloseTo(20, 6); expect(d.steadiness).toBeCloseTo(1, 6);
    expect(dominantWind([{ speed: 10, from: 350 }, { speed: 10, from: 10 }])!.from).toBe(0); // across north, not 180
    expect(compass(225)).toBe("SW");
  });

  it("finds where it is hottest and wettest, sums rain over 24 h, and says forecast from now", () => {
    const a = analyse([
      place(54, 24, () => ({ t: 31 })),
      place(55, 24, (h) => ({ t: h === 24 ? 44 : 36, rain: h > 24 && h <= 36 ? 1.5 : 0 })), // 12 h × 1.5 = 18 mm ahead
      place(54, 25, (h) => ({ t: 29, rain: h < 24 ? 0.5 : 0 })), // 24 h × 0.5 = 12 mm behind
    ])!;
    expect(a.temp.now.max).toMatchObject({ lon: 55, v: 44 });
    expect(a.temp.now.min).toMatchObject({ lat: 25, v: 29 });
    expect(a.rain.next24.max.v).toBeCloseTo(18, 6);
    expect(a.rain.past24.max.v).toBeCloseTo(12, 6);
    expect(a.rain.next24.wetShare).toBeCloseTo(1 / 3, 6);
    const heavy = a.risks.find((r) => r.kind === "heavy_rain")!;
    expect(heavy).toMatchObject({ when: "forecast", level: 1, points: 1 });
    expect(a.risks.some((r) => r.kind === "heat")).toBe(false); // 44 °C is below the 45 °C rule
  });

  it("strong gusts, thunder potential and a pressure fall are flagged with their rule; calm weather flags nothing", () => {
    const a = analyse([
      place(54, 24, (h) => ({ gust: h === 30 ? 80 : 20, cape: h === 28 ? 1800 : 0, pressure: 1012 - (h / 24) * 8 })), // −8 hPa in 24 h
      place(55, 24, () => ({})),
    ])!;
    expect(a.risks.find((r) => r.kind === "strong_wind")).toMatchObject({ when: "forecast", level: 2 });
    expect(a.risks.find((r) => r.kind === "thunder")).toMatchObject({ when: "forecast", level: 1 });
    expect(a.pressure!.change24.fall.v).toBeCloseTo(-8, 6);
    expect(a.risks.find((r) => r.kind === "pressure")).toMatchObject({ level: 1 });
    expect(analyse([place(54, 24, () => ({})), place(55, 24, () => ({}))])!.risks).toEqual([]);
  });
});

describe("administrative areas", () => {
  it("point in polygon counts holes and islands (even–odd)", async () => {
    const { inPolygon } = await import("./regions");
    const outer: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    const hole: [number, number][] = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
    expect(inPolygon(2, 2, [outer, hole])).toBe(true);
    expect(inPolygon(5, 5, [outer, hole])).toBe(false);
    expect(inPolygon(11, 5, [outer, hole])).toBe(false);
  });
  it("places points in their country (Natural Earth): Abu Dhabi in the UAE, Riyadh in Saudi Arabia", async () => {
    const { byCountry } = await import("./regions");
    const mk = (lon: number, lat: number) => ({ lon, lat, nowIndex: 0, utcOffset: 0, current: { t: 30, wind: 10, gust: 20 }, hourly: { rain: [0] } }) as unknown as Place;
    const r = await byCountry([mk(54.37, 24.45), mk(46.68, 24.71), mk(46.7, 24.6)]);
    expect(Object.fromEntries(r.map((x) => [x.name, x.points]))).toEqual({ "Saudi Arabia": 2, "United Arab Emirates": 1 });
  });
});
