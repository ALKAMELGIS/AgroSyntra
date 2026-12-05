import type { Map as MlMap } from "maplibre-gl";
import type { Aloft } from "./aloft";
import { compass, RULES, sideOf, type Analysis, type Series, type Spot } from "./analysis";
import type { RegionStat } from "./regions";

/**
 * The analysis as a printable report (Save as PDF from the print dialog): ten sections, the map as it is on screen
 * (base map + weather layer), the 48 h charts, the tables, the period, the sources and what is missing. Raw values
 * (the model's) and computed results (statistics, flags) are kept apart and named as such.
 */
type Bounds = { west: number; south: number; east: number; north: number };
type Meta = { model: string; at?: number; off: number; ar: boolean };

/** The map and the weather layer drawn together into one image (the map canvas is read on its next frame). */
export function snapshot(map: MlMap): Promise<string | null> {
  return new Promise((resolve) => {
    const done = () => {
      try {
        const base = map.getCanvas();
        const host = map.getContainer();
        const W = host.clientWidth, H = host.clientHeight;
        const c = document.createElement("canvas");
        c.width = W; c.height = H;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(base, 0, 0, W, H);
        const lay = host.querySelector<HTMLCanvasElement>("canvas.wt-layer");
        if (lay) {
          const r = lay.getBoundingClientRect(), m = host.getBoundingClientRect();
          ctx.drawImage(lay, r.left - m.left, r.top - m.top, r.width, r.height);
        }
        resolve(c.toDataURL("image/jpeg", 0.85));
      } catch { resolve(null); } // a tainted canvas (a basemap without CORS) gives no image; the report says so
    };
    map.once("render", done);
    map.triggerRepaint();
    window.setTimeout(() => resolve(null), 3000);
  });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const f1 = (v: number) => (Number.isFinite(v) ? (Math.round(v * 10) / 10).toString() : "—");
const f0 = (v: number) => (Number.isFinite(v) ? Math.round(v).toString() : "—");

function chart(s: Series, now: number, unit: string, bars = false): string {
  if (s.time.length < 2) return "<p>No series.</p>";
  const W = 640, H = 150, P = 36;
  const lo = Math.min(...s.min, bars ? 0 : Infinity), hi = Math.max(...s.max, lo + 1);
  const x = (t: number) => P + ((t - s.time[0]) / (s.time[s.time.length - 1] - s.time[0])) * (W - P - 8);
  const y = (v: number) => H - 20 - ((v - lo) / (hi - lo)) * (H - 32);
  const band = `M${s.time.map((t, i) => `${x(t)},${y(s.max[i])}`).join("L")}L${[...s.time].reverse().map((t, k) => `${x(t)},${y(s.min[s.time.length - 1 - k])}`).join("L")}Z`;
  const line = s.time.map((t, i) => `${i ? "L" : "M"}${x(t)},${y(s.mean[i])}`).join("");
  const body = bars ? s.time.map((t, i) => `<rect x="${x(t) - 3}" y="${y(s.max[i])}" width="6" height="${Math.max(0, y(lo) - y(s.max[i]))}" fill="#2E7FC0"/>`).join("")
    : `<path d="${band}" fill="rgba(22,112,70,.15)"/><path d="${line}" fill="none" stroke="#167046" stroke-width="2"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%"><text x="2" y="12" font-size="10" fill="#5B6660">${f1(hi)} ${unit}</text><text x="2" y="${H - 20}" font-size="10" fill="#5B6660">${f1(lo)}</text>${body}<line x1="${x(now)}" x2="${x(now)}" y1="6" y2="${H - 18}" stroke="#14201A" stroke-dasharray="3 3"/><text x="${x(now)}" y="${H - 4}" font-size="10" text-anchor="middle" fill="#5B6660">now</text></svg>`;
}

export function reportHtml(a: Analysis, b: Bounds, m: Meta, img: string | null, regions: RegionStat[] | null, aloft: Aloft | null): string {
  const d = (t?: number) => (t ? new Date((t + m.off) * 1000).toISOString().slice(0, 16).replace("T", " ") : "");
  const at = (s: Spot) => `${s.lat.toFixed(3)}, ${s.lon.toFixed(3)} (${sideOf(s, b)})${s.time ? `, ${d(s.time)}` : ""}`;
  const flags = a.risks.length
    ? `<table><tr><th>Flag</th><th>Now / forecast</th><th>Level</th><th>Value</th><th>Where, when</th><th>Points</th><th>Rule</th></tr>${a.risks.map((r) => `<tr><td>${r.kind.replace("_", " ")}</td><td>${r.when}</td><td>${r.level}</td><td>${f1(r.where.v)}</td><td>${at(r.where)}</td><td>${r.points}</td><td>${esc(r.rule)}</td></tr>`).join("")}</table>`
    : "<p>No value above the thresholds in the area for the next 24 hours.</p>";
  const summary = [
    `Air ${f0(a.temp.now.min.v)}–${f0(a.temp.now.max.v)} °C now (mean ${f1(a.temp.now.mean)}), up to ${f0(a.temp.next24.max.v)} °C in the next 24 h.`,
    `Wind ${f0(a.wind.now.mean)} km/h on average${a.wind.dominant ? ` from the ${compass(a.wind.dominant.from)}` : ""}${a.wind.gust24 ? `, gusts up to ${f0(a.wind.gust24.v)} km/h` : ""}.`,
    a.rain.next24.max.v < 0.1 ? "No rain expected in the next 24 h." : `Rain expected: up to ${f1(a.rain.next24.max.v)} mm in 24 h, ${Math.round(a.rain.next24.wetShare * 100)}% of the area ≥ 1 mm.`,
    a.risks.length ? `${a.risks.length} flag${a.risks.length > 1 ? "s" : ""}: ${a.risks.map((r) => `${r.kind.replace("_", " ")} (${r.when})`).join(", ")}.` : "No flags.",
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Weather analysis ${d(a.nowTime)}</title><style>
  body{font:13px/1.5 Inter,system-ui,sans-serif;color:#14201A;margin:28px;max-width:820px}h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #E6E9E6;padding-bottom:4px}
  table{border-collapse:collapse;width:100%;font-size:12px}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #EEF0ED}th{color:#5B6660;font-weight:600}.muted{color:#5B6660;font-size:11.5px}img{width:100%;border-radius:8px}
  .k{display:inline-block;padding:1px 6px;border-radius:6px;background:#EEF0ED;font-size:11px}@media print{body{margin:12mm}h2{break-after:avoid}}</style></head><body>
  <h1>Weather analysis</h1><p class="muted">Area ${b.south.toFixed(3)}–${b.north.toFixed(3)} N, ${b.west.toFixed(3)}–${b.east.toFixed(3)} E · ${a.points} model points · period ${d(a.from)} → ${d(a.to)} (local time) · now ${d(a.nowTime)} · ${esc(m.model)} (Open-Meteo), fetched ${m.at ? new Date(m.at).toISOString().slice(0, 16).replace("T", " ") : ""} UTC</p>
  ${img ? `<img src="${img}" alt="Map of the area with the weather layer">` : `<p class="muted">The map image could not be captured (the basemap does not allow it).</p>`}
  <h2>1. Executive summary</h2><ul>${summary.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
  <h2>2. Current conditions <span class="k">model values, ${d(a.nowTime)}</span></h2><table><tr><th>Variable</th><th>Min</th><th>Mean</th><th>Max</th><th>Max at</th></tr>
   <tr><td>Air temperature, °C</td><td>${f1(a.temp.now.min.v)}</td><td>${f1(a.temp.now.mean)}</td><td>${f1(a.temp.now.max.v)}</td><td>${at(a.temp.now.max)}</td></tr>
   <tr><td>Wind at 10 m, km/h</td><td>${f1(a.wind.now.min.v)}</td><td>${f1(a.wind.now.mean)}</td><td>${f1(a.wind.now.max.v)}</td><td>${at(a.wind.now.max)}</td></tr>
   <tr><td>Relative humidity, %</td><td>${f0(a.humidity.min.v)}</td><td>${f0(a.humidity.mean)}</td><td>${f0(a.humidity.max.v)}</td><td>${at(a.humidity.max)}</td></tr>
   ${a.pressure ? `<tr><td>Pressure (MSL), hPa</td><td>${f1(a.pressure.now.min.v)}</td><td>${f1(a.pressure.now.mean)}</td><td>${f1(a.pressure.now.max.v)}</td><td>${at(a.pressure.now.max)}</td></tr>` : ""}
   <tr><td>Cloud cover, %</td><td></td><td>${f0(a.clouds.mean)}</td><td></td><td></td></tr></table>
  <h2>3. Spatial distribution <span class="k">computed</span></h2><p>Hottest ${at(a.temp.now.max)}; coolest ${at(a.temp.now.min)}; windiest ${at(a.wind.now.max)}; wettest in the next 24 h ${at(a.rain.next24.max)}.</p>
   ${regions && regions.length ? `<table><tr><th>Country</th><th>Points</th><th>Mean °C</th><th>Max °C</th><th>Max wind km/h</th><th>Rain 24 h mean / max, mm</th></tr>${regions.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.points}</td><td>${f1(r.tMean)}</td><td>${f1(r.tMax)}</td><td>${f0(r.windMax)}</td><td>${f1(r.rain24)} / ${f1(r.rain24Max)}</td></tr>`).join("")}</table><p class="muted">Boundaries: Natural Earth 1:50m (countries).</p>` : ""}
  <h2>4. Temporal trend <span class="k">computed, mean with min–max of the area</span></h2>${chart(a.temp.series, a.nowTime, "°C")}
  <h2>5. Wind</h2><p>Mean ${f1(a.wind.now.mean)} km/h${a.wind.dominant ? `, dominant from ${compass(a.wind.dominant.from)} (${a.wind.dominant.from}°), vector mean ${f1(a.wind.dominant.speed)} km/h, steadiness ${Math.round(a.wind.dominant.steadiness * 100)}%` : ""}. ${a.wind.gust24 ? `Strongest gust in 24 h ${f0(a.wind.gust24.v)} km/h at ${at(a.wind.gust24)}.` : "Gusts: missing."}</p>${chart(a.wind.series, a.nowTime, "km/h")}
   ${aloft ? `<table><tr><th>Level</th><th>Height</th><th>Mean km/h</th><th>Max km/h</th><th>From</th><th>Steadiness</th></tr>${aloft.levels.map((l) => `<tr><td>${l.hPa} hPa</td><td>${l.heightM ?? "—"} m</td><td>${f1(l.mean)}</td><td>${f1(l.max.v)}</td><td>${l.dominant ? `${compass(l.dominant.from)} (${l.dominant.from}°)` : "—"}</td><td>${l.dominant ? Math.round(l.dominant.steadiness * 100) + "%" : "—"}</td></tr>`).join("")}</table>${aloft.shear != null ? `<p>The wind at 500 hPa is ${f1(aloft.shear)} km/h ${aloft.shear >= 0 ? "stronger" : "weaker"} than at 10 m (${aloft.points} points).</p>` : ""}` : `<p class="muted">Winds aloft: not loaded.</p>`}
  <h2>6. Rainfall</h2><p>Last 24 h: up to ${f1(a.rain.past24.max.v)} mm (mean ${f1(a.rain.past24.mean)}). Next 24 h: up to ${f1(a.rain.next24.max.v)} mm (mean ${f1(a.rain.next24.mean)}), ${Math.round(a.rain.next24.wetShare * 100)}% of the area ≥ 1 mm${a.rain.peakHour ? `; peak ${f1(a.rain.peakHour.v)} mm/h at ${at(a.rain.peakHour)}` : ""}.</p>${chart(a.rain.series, a.nowTime, "mm/h", true)}
  <h2>7. Temperature</h2><p>Now ${f1(a.temp.now.min.v)}–${f1(a.temp.now.max.v)} °C; next 24 h highest ${f1(a.temp.next24.max.v)} °C at ${at(a.temp.next24.max)}, lowest ${f1(a.temp.next24.min.v)} °C at ${at(a.temp.next24.min)}. No climate normal is loaded, so no anomaly against the long-term average is given.</p>
  <h2>8. Weather anomalies and flags <span class="k">computed</span></h2>${flags}${a.pressure ? `<p>Pressure change over the last 24 h: ${f1(a.pressure.change24.fall.v)} to ${f1(a.pressure.change24.rise.v)} hPa.</p>` : ""}
  <h2>9. Forecast assessment</h2><p>Hours after ${d(a.nowTime)} are forecast from one model (${esc(m.model)}); they are not certain. Flags marked "forecast" are possible, not confirmed. Hours before it are the model's analysis, not station readings.</p>
  <h2>10. Key findings</h2><ul>${summary.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
  <h2>Methods and sources</h2><p class="muted">Data: Open-Meteo forecast API (${esc(m.model)}), hourly, at ${a.points} grid points over the view. Statistics: min / mean / max over the points; wind direction as the vector mean of the 10 m wind; rain as the sum of hourly values. Rules: ${Object.entries(RULES).map(([k, v]) => `${k.replace("_", " ")}: ${esc(v)}`).join("; ")}.${a.missing.length ? ` Missing: ${esc(a.missing.join(", "))}.` : ""}</p>
  <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
}
