import { afterEach, describe, expect, it, vi } from "vitest";
import { forecast, isLimitError, limitPausedUntil } from "./openMeteo";

const raw = (lat: number, lon: number) => ({ latitude: lat, longitude: lon, utc_offset_seconds: 0, current: { time: 0 }, hourly: { time: [0] }, daily: { time: [0] } });
const reply = (url: string) => {
  const q = new URL(url).searchParams;
  const la = q.get("latitude")!.split(",").map(Number), lo = q.get("longitude")!.split(",").map(Number);
  return new Response(JSON.stringify(la.length === 1 ? raw(la[0], lo[0]) : la.map((x, i) => raw(x, lo[i]))));
};

afterEach(() => vi.restoreAllMocks());

describe("forecast", () => {
  it("asks only for places it does not have yet", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => reply(String(u)));
    await forecast([[10, 20], [11, 20]], "best_match", { days: 2 });
    const out = await forecast([[11, 20], [12, 20]], "best_match", { days: 2 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(new URL(String(f.mock.calls[1][0])).searchParams.get("longitude")).toBe("12.000");
    expect(out.map((p) => p.lon)).toEqual([11, 12]);
  });

  it("pauses after the hourly limit and keeps cached places", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ reason: "Hourly API request limit exceeded. Please try again in the next hour." }), { status: 429 }));
    await expect(forecast([[30, 5]], "best_match", { days: 2 })).rejects.toSatisfy(isLimitError);
    expect(limitPausedUntil()).toBeGreaterThan(Date.now());
    await expect(forecast([[31, 5]], "best_match", { days: 2 })).rejects.toSatisfy(isLimitError);
    expect(f).toHaveBeenCalledTimes(1); // no retry while paused
    const cached = await forecast([[10, 20]], "best_match", { days: 2, maxAgeMs: 0 });
    expect(cached[0].lon).toBe(10);
  });
});
