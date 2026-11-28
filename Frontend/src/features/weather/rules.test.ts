import { describe, expect, it } from "vitest";
import { DISEASES, diseaseFor, etc, frostRisk, gdd, heatRisk, kcFromNdvi, spray, sprayUntil, waterBalance, wetHour, type Hour } from "./rules";

const h = (t: number, rh = 50, rain = 0, wind = 8, gust: number | null = 12): Hour => ({ t, rh, rain, wind, gust });

describe("crop-weather rules, known answers", () => {
  it("heat 0 / 0.5 / 1 at 30 / 35 / 40 °C", () => {
    expect([heatRisk(30), heatRisk(35), heatRisk(40), heatRisk(45), heatRisk(20)]).toEqual([0, 0.5, 1, 1, 0]);
  });
  it("frost 1 at 0 °C, 0 at 4 °C", () => {
    expect([frostRisk(0), frostRisk(-3), frostRisk(2), frostRisk(4), frostRisk(10)]).toEqual([1, 1, 0.5, 0, 0]);
  });
  it("leaf wetness", () => {
    expect(wetHour(15, 92, 0)).toBe(true);
    expect(wetHour(15, 60, 0.1)).toBe(true);
    expect(wetHour(30, 95, 0)).toBe(false);
    expect(wetHour(9, 95, 0)).toBe(false);
  });
  it("spray: 1 with rain or wind > 20, 0.5 at wind 2, 0 at wind 8 and 22 °C", () => {
    expect(spray(h(22, 50, 0.5)).score).toBe(1);
    expect(spray(h(22, 50, 0, 21)).score).toBe(1);
    expect(spray(h(22, 50, 0, 2)).score).toBe(0.5);
    expect(spray(h(22, 50, 0, 8)).score).toBe(0);
    expect(spray(h(33)).reason).toBe("heat");
    expect(spray(h(22, 50, 0, 8, 30)).score).toBe(0.5);
    const hours = [h(22), h(23), h(24), h(22, 50, 1), h(22)];
    expect(sprayUntil(hours, 0)).toBe(3);
  });
  it("Hutton = 0.5 on the first qualifying day and 1 on the second", () => {
    const wetDay = Array.from({ length: 24 }, (_, i) => h(12 + (i % 6), i < 8 ? 93 : 70));
    const dryDay = Array.from({ length: 24 }, () => h(14, 60));
    expect(DISEASES.hutton.day(wetDay)).toBe(0.5);
    expect(DISEASES.hutton.day(wetDay, wetDay)).toBe(1);
    expect(DISEASES.hutton.day(wetDay, dryDay)).toBe(0.5);
    expect(DISEASES.hutton.day(dryDay, wetDay)).toBe(0);
    const cold = wetDay.map((x, i) => (i === 3 ? { ...x, t: 8 } : x));
    expect(DISEASES.hutton.day(cold)).toBe(0);
  });
  it("other disease models", () => {
    const rain = (mm: number) => Array.from({ length: 24 }, (_, i) => h(15, 60, i === 0 ? mm : 0));
    expect([DISEASES.downy_grape.day(rain(12)), DISEASES.downy_grape.day(rain(6)), DISEASES.downy_grape.day(rain(2))]).toEqual([1, 0.5, 0]);
    const wet = (n: number, t = 20, rh = 96) => Array.from({ length: 24 }, (_, i) => h(t, i < n ? rh : 60));
    expect([DISEASES.rust.day(wet(6)), DISEASES.rust.day(wet(3)), DISEASES.rust.day(wet(2))]).toEqual([1, 0.5, 0]);
    expect([DISEASES.leaf_blight.day(wet(11, 25)), DISEASES.leaf_blight.day(wet(6, 25)), DISEASES.leaf_blight.day(wet(11, 15))]).toEqual([1, 0.5, 0]);
    expect([DISEASES.downy_onion.day(wet(6, 10)), DISEASES.downy_onion.day(wet(6, 10, 92))]).toEqual([1, 0]);
  });
  it("crop → disease model, English and Arabic", () => {
    expect(diseaseFor("Potato").id).toBe("hutton");
    expect(diseaseFor("طماطم").id).toBe("hutton");
    expect(diseaseFor("Winter wheat").id).toBe("rust");
    expect(diseaseFor("شعير").id).toBe("rust");
    expect(diseaseFor("Maize").id).toBe("leaf_blight");
    expect(diseaseFor("عنب").id).toBe("downy_grape");
    expect(diseaseFor("بصل").id).toBe("downy_onion");
    expect(diseaseFor("Alfalfa").id).toBe("leaf");
    expect(diseaseFor(null).id).toBe("leaf");
  });
  it("Kc from NDVI, ETc in mm and m³, GDD, water balance", () => {
    expect(kcFromNdvi(0.6)).toBeCloseTo(0.85, 10);
    expect(kcFromNdvi(0)).toBe(0.15);
    expect(kcFromNdvi(0.95)).toBe(1.2);
    const w = etc(6, 0.85, 12.5);
    expect(w.mm).toBeCloseTo(5.1, 10);
    expect(w.m3).toBeCloseTo(637.5, 10);
    const days = [{ tmax: 20, tmin: 6 }, { tmax: 12, tmin: 2 }, { tmax: 4, tmin: -4 }];
    expect(gdd(days, 0)).toBe(13 + 7 + 0);
    expect(gdd(days, 5)).toBe(8 + 2);
    expect(gdd(days, 10)).toBe(3);
    expect(waterBalance([{ rain: 10, et0: 4 }, { rain: 0, et0: 5 }])).toBe(1);
  });
});
