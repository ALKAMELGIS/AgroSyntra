import { Pause, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { num } from "@/lib/format";
import "./rootzone.css";

/**
 * The root zone, drawn: a plant with its roots in the soil profile, every soil layer and every root coloured by how much
 * water it holds, for any day of the water balance (last week + forecast).
 *
 * The water balance is one bucket (FAO-56): total available water (TAW) of the root zone and how much of it is used
 * (depletion). How the water is spread over depth is estimated with the classic 40-30-20-10 root-uptake pattern — the top
 * quarter of the root zone supplies 40 % of the water, so it dries first and refills first. The picture says so.
 */
export type RzDay = { date: string; depletion: number; soil_water_pct: number; forecast: boolean; etc: number; eff_rain: number; irrigation: number };
type Props = { days: RzDay[]; today: string; tawMm: number; rawMm: number; rootDepthM: number; soil: string; crop: string; seed: string;
  /** the plan's advice for today (shown while today is on screen) */
  todayNote?: { label: string; tone: string; text: string } };

const W = 640, H = 430, GROUND = 96, SOIL_BOTTOM = H - 8, N = 4;
const UPTAKE = [0.4, 0.3, 0.2, 0.1];

type Layer = { i: number; top: number; bottom: number; topM: number; bottomM: number; water: number; mm: number; capMm: number; deep?: boolean };
type Seg = { d: string; w: number; y: number; gen: number; flow: boolean };

/** Depletion (mm) spread over the N root-zone layers by the uptake pattern; overflow goes to the next layer with room. */
export function layerWater(depl: number, taw: number): number[] {
  const cap = taw / N;
  const d = UPTAKE.map((w) => Math.min(cap, Math.max(0, depl) * w));
  let left = Math.max(0, depl) - d.reduce((a, b) => a + b, 0);
  for (let i = 0; i < N && left > 1e-6; i++) { const room = cap - d[i]; const take = Math.min(room, left); d[i] += take; left -= take; }
  return d.map((x) => (cap > 0 ? 1 - x / cap : 0));
}
/** Water-stress coefficient Ks (FAO-56): 1 while depletion ≤ RAW, falls linearly to 0 at TAW. */
export function ks(depl: number, taw: number, raw: number): number {
  return depl <= raw ? 1 : Math.max(0, Math.min(1, (taw - depl) / Math.max(1e-6, taw - raw)));
}

function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}

/** A branching root system (deterministic per field): tapered curved segments down to the rooting depth. */
function growRoots(seed: string, rootBottom: number): Seg[] {
  const r = rng(seed);
  const out: Seg[] = [];
  const cx = W / 2;
  const grow = (x: number, y: number, ang: number, len: number, w: number, gen: number) => {
    if (gen > 5 || w < 0.45 || len < 7) return;
    const bend = (r() - 0.5) * 0.5;
    let a = Math.max(0.08, Math.min(Math.PI - 0.08, ang + bend));
    let x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    if (y2 > rootBottom) { const k = (rootBottom - y) / Math.max(1e-6, y2 - y); x2 = x + (x2 - x) * k; y2 = rootBottom; a = Math.PI / 2; }
    x2 = Math.max(16, Math.min(W - 40, x2));
    if (y2 < GROUND + 8) { y2 = GROUND + 8 + r() * 6; a = Math.max(a, 0.12); } // roots stay in the soil
    const mx = (x + x2) / 2 + (r() - 0.5) * len * 0.35, my = Math.max(GROUND + 5, (y + y2) / 2 + (r() - 0.5) * len * 0.2);
    out.push({ d: `M${x.toFixed(1)},${y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`, w, y: (y + y2) / 2, gen, flow: gen <= 2 });
    if (y2 >= rootBottom - 1) return;
    const kids = gen < 2 ? 2 + Math.round(r()) : 1 + Math.round(r() * 1.4);
    for (let k = 0; k < kids; k++) {
      const spread = (k - (kids - 1) / 2) * (0.55 + r() * 0.35);
      const down = Math.PI / 2 + (a - Math.PI / 2) * 0.75;
      grow(x2, y2, down + spread, len * (0.72 + r() * 0.18), w * (0.62 + r() * 0.12), gen + 1);
    }
  };
  const mains = 7;
  for (let i = 0; i < mains; i++) {
    const t = i / (mains - 1);
    const ang = Math.PI * (0.06 + 0.88 * t) + (r() - 0.5) * 0.12; // fan from right-down to left-down
    const len = 70 + r() * 26 + (1 - Math.abs(t - 0.5) * 2) * 22;
    grow(cx + (t - 0.5) * 34, GROUND + 6, ang, len, 8 - Math.abs(t - 0.5) * 4, 0);
  }
  // tap root
  grow(cx, GROUND + 4, Math.PI / 2, 62, 8, 0);
  return out;
}

const mix = (a: string, b: string, t: number) => {
  const p = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * Math.max(0, Math.min(1, t)))).join(",")})`;
};
const soilColor = (w: number, deep = false) => mix(deep ? "#CDB892" : "#E2CDA2", deep ? "#5E4630" : "#4A3020", 0.15 + w * 0.85);
const state = (w: number) => (w >= 0.5 ? "ok" : w >= 0.25 ? "mild" : w >= 0.1 ? "moderate" : "severe");
const STATE_LABEL: Record<string, string> = { ok: "No stress", mild: "Mild stress", moderate: "Moderate stress", severe: "Severe stress" };
const rootColor = (w: number) => (w >= 0.5 ? "#F1DFBA" : w >= 0.25 ? "#D9B36A" : w >= 0.1 ? "#C26BD6" : "#8E3FB0");

export function RootZone({ days, today, tawMm, rawMm, rootDepthM, soil, crop, seed, todayNote }: Props) {
  const start = Math.max(0, days.findIndex((d) => d.date === today) >= 0 ? days.findIndex((d) => d.date === today) : days.findIndex((d) => d.forecast) - 1);
  const [idx, setIdx] = useState(start < 0 ? days.length - 1 : start);
  const [playing, setPlaying] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => { setIdx(start < 0 ? days.length - 1 : start); }, [days.length, start]);
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setIdx((i) => { if (i >= days.length - 1) { setPlaying(false); return i; } return i + 1; }), 900);
    return () => window.clearInterval(t);
  }, [playing, days.length]);

  const day = days[Math.min(idx, days.length - 1)];
  const depl = day?.depletion ?? 0;
  const water = layerWater(depl, tawMm);
  const k = ks(depl, tawMm, rawMm);
  const swp = Math.max(0, Math.min(100, day?.soil_water_pct ?? 0));

  // depth scale: the root zone plus 40 % below it (the drawing shows where roots stop)
  const totalM = Math.max(0.6, rootDepthM * 1.4);
  const yOf = (m: number) => GROUND + (m / totalM) * (SOIL_BOTTOM - GROUND);
  const rootBottom = yOf(rootDepthM);
  const layers: Layer[] = [
    ...Array.from({ length: N }, (_, i) => ({ i, topM: (rootDepthM * i) / N, bottomM: (rootDepthM * (i + 1)) / N, top: yOf((rootDepthM * i) / N), bottom: yOf((rootDepthM * (i + 1)) / N),
      water: water[i], mm: (tawMm / N) * water[i], capMm: tawMm / N })),
    { i: N, topM: rootDepthM, bottomM: totalM, top: rootBottom, bottom: SOIL_BOTTOM, water: Math.min(1, Math.max(water[N - 1], 0.55)), mm: 0, capMm: 0, deep: true },
  ];
  const segs = useMemo(() => growRoots(seed, rootBottom - 2), [seed, rootBottom]);
  const layerAt = (y: number) => Math.max(0, Math.min(N - 1, Math.floor(((y - GROUND) / Math.max(1, rootBottom - GROUND)) * N)));
  const overall = k >= 0.999 ? "ok" : k >= 0.6 ? "mild" : k >= 0.3 ? "moderate" : "severe";
  const canopy = mix("#C9A227", "#2F9E44", k);
  const f = focus != null ? layers[focus] : null;
  const dayLabel = (d: RzDay) => new Date(d.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  return (
    <section className={`rz rz--${overall}`} aria-label="Root zone water">
      <div className="rz-stage">
        <svg viewBox={`0 0 ${W} ${H}`} className="rz-svg" role="img"
          aria-label={`Root zone ${dayLabel(day)}: ${swp}% soil water, ${STATE_LABEL[overall].toLowerCase()}. Layers from top: ${layers.slice(0, N).map((l) => `${Math.round(l.water * 100)}%`).join(", ")}.`}>
          <defs>
            <linearGradient id="rz-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--rz-sky-1)" /><stop offset="1" stopColor="var(--rz-sky-2)" /></linearGradient>
            <linearGradient id="rz-bark" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#6B4A2E" /><stop offset=".45" stopColor="#9C7148" /><stop offset="1" stopColor="#5A3C24" /></linearGradient>
            <pattern id="rz-grain" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="5" r="1.1" fill="#000" opacity=".09" /><circle cx="15" cy="12" r="1.6" fill="#fff" opacity=".07" />
              <circle cx="9" cy="18" r=".9" fill="#000" opacity=".1" /><circle cx="19" cy="3" r=".8" fill="#000" opacity=".08" />
            </pattern>
            <pattern id="rz-cracks" width="70" height="40" patternUnits="userSpaceOnUse">
              <path d="M2 8 l14 6 l9 -4 l12 9 M40 4 l8 12 l15 3 M10 30 l12 -5 l10 8 l18 -3" stroke="#6B4E2E" strokeWidth="1.1" fill="none" opacity=".55" strokeLinecap="round" />
            </pattern>
            <filter id="rz-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4" /></filter>
          </defs>

          {/* sky + canopy base + ground */}
          <rect x="0" y="0" width={W} height={GROUND} fill="url(#rz-sky)" />
          <g className="rz-sun" opacity={day?.forecast ? 0.75 : 1}>
            <circle cx={W - 70} cy={34} r={14} fill="#FDB022" opacity={0.25 + Math.min(1, (day?.etc ?? 0) / 8) * 0.6} />
            <circle cx={W - 70} cy={34} r={8} fill="#FDB022" />
          </g>
          {(day?.eff_rain ?? 0) + (day?.irrigation ?? 0) > 0.5 && (
            <g className="rz-rain">{Array.from({ length: 14 }, (_, i) => <line key={i} x1={150 + i * 26} y1={8 + (i % 3) * 9} x2={146 + i * 26} y2={20 + (i % 3) * 9} />)}</g>
          )}
          <path d={`M${W / 2 - 150} ${GROUND - 6} Q${W / 2 - 90} -30 ${W / 2} -6 Q${W / 2 + 90} -30 ${W / 2 + 150} ${GROUND - 6} Z`} fill={canopy} opacity=".92" className="rz-canopy" />
          <path d={`M${W / 2 - 17} 0 C${W / 2 - 15} 40 ${W / 2 - 22} 70 ${W / 2 - 30} ${GROUND + 8} L${W / 2 + 30} ${GROUND + 8} C${W / 2 + 22} 70 ${W / 2 + 15} 40 ${W / 2 + 17} 0 Z`} fill="url(#rz-bark)" />

          {/* soil layers */}
          {layers.map((l) => (
            <g key={l.i} className={`rz-layer ${focus === l.i ? "is-focus" : ""}`} tabIndex={0} role="button"
              aria-label={l.deep ? `Below the roots, ${num(l.topM, 2)}–${num(l.bottomM, 2)} m` : `Layer ${num(l.topM, 2)}–${num(l.bottomM, 2)} m: ${Math.round(l.water * 100)}% water, ${STATE_LABEL[state(l.water)]}`}
              onMouseEnter={() => setFocus(l.i)} onMouseLeave={() => setFocus(null)} onFocus={() => setFocus(l.i)} onBlur={() => setFocus(null)} onClick={() => setFocus((x) => (x === l.i ? null : l.i))}>
              <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill={soilColor(l.water, l.deep)} className="rz-band" />
              <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill="url(#rz-grain)" />
              {!l.deep && l.water < 0.35 && <rect x="0" y={l.top} width={W} height={l.bottom - l.top} fill="url(#rz-cracks)" opacity={Math.min(1, (0.35 - l.water) * 3.4)} />}
              <line x1="0" x2={W} y1={l.bottom} y2={l.bottom} className="rz-boundary" />
              {/* stress scale on the right edge */}
              <rect x={W - 30} y={l.top + 1} width="30" height={Math.max(0, l.bottom - l.top - 2)} className={`rz-edge rz-edge--${l.deep ? "deep" : state(l.water)}`} />
            </g>
          ))}
          <path d={`M0 ${GROUND} ${Array.from({ length: 33 }, (_, i) => `L${i * 20} ${GROUND + (i % 2 ? 1.5 : -1.2)}`).join(" ")} L${W} ${GROUND}`} className="rz-surface" stroke={mix("#B08D3C", "#3F8F3A", k)} />

          {/* roots: coloured by the water of the layer they are in; water flowing up the main roots while they can take it */}
          <g className="rz-roots">
            {segs.map((s, i) => {
              const w = water[layerAt(s.y)];
              const hot = focus != null && focus < N && layerAt(s.y) === focus;
              return (
                <g key={i} className={hot ? "is-hot" : undefined}>
                  {w < 0.25 && <path d={s.d} stroke={rootColor(w)} strokeWidth={s.w + 3.5} filter="url(#rz-glow)" className="rz-stress-glow" />}
                  <path d={s.d} stroke={rootColor(w)} strokeWidth={s.w} className="rz-root" />
                  {s.flow && w >= 0.25 && <path d={s.d} strokeWidth={Math.max(1, s.w * 0.35)} className="rz-flow" style={{ opacity: Math.min(1, 0.25 + w) }} />}
                </g>
              );
            })}
          </g>
          {/* root depth marker */}
          <line x1="12" x2={W - 38} y1={rootBottom} y2={rootBottom} className="rz-rootline" />
          <text x="14" y={rootBottom - 6} className="rz-depth-label">Roots {num(rootDepthM, 2)} m</text>
          {layers.slice(0, N).map((l) => <text key={l.i} x="14" y={l.top + 16} className="rz-depth">{num(l.topM, 2)} m</text>)}
          <text x={W - 15} y={GROUND - 8} className="rz-edge-label" textAnchor="middle">Stress</text>
        </svg>

        <ul className="rz-legend" aria-label="Roots">
          <li><i style={{ background: "#F1DFBA" }} />Roots taking water</li>
          <li><i style={{ background: "#D9B36A" }} />Short of water</li>
          <li><i style={{ background: "#C26BD6" }} />Water-stressed</li>
        </ul>
        {/* the layer under the pointer / tapped */}
        {f && (
          <div className="rz-tip" style={{ top: `${((f.top + f.bottom) / 2 / H) * 100}%` }} role="status">
            {f.deep ? (<><b>Below the roots</b><small>{num(f.topM, 2)}–{num(f.bottomM, 2)} m · not used by the crop now</small></>) : (<>
              <b>{num(f.topM, 2)}–{num(f.bottomM, 2)} m</b>
              <span className={`rz-pill rz-pill--${state(f.water)}`}>{STATE_LABEL[state(f.water)]}</span>
              <div className="rz-tip-bar"><i style={{ width: `${Math.round(f.water * 100)}%` }} /></div>
              <small className="num">{Math.round(f.water * 100)}% · {num(f.mm, 0)} of {num(f.capMm, 0)} mm available</small>
              <small>Supplies {Math.round(UPTAKE[f.i] * 100)}% of the crop's water</small>
            </>)}
          </div>
        )}
      </div>

      <aside className="rz-panel">
        <div className="rz-head">
          <small>Root-zone water · {day?.date === today ? "Today" : dayLabel(day)}{day?.forecast && day?.date !== today ? " · forecast" : ""}</small>
          <strong className="num">{swp}%</strong>
          <span className={`rz-pill rz-pill--${overall}`}>{STATE_LABEL[overall]}</span>
          {todayNote && idx === start && <span className="rz-advice"><span className={`ir-chip ir-chip--${todayNote.tone}`}>{todayNote.label}</span> {todayNote.text}</span>}
        </div>
        <Meter label="Soil moisture" value={swp} marker={Math.round(100 * (1 - rawMm / Math.max(1, tawMm)))} markerLabel="irrigate below" />
        <Meter label="Root water uptake (Ks)" value={Math.round(k * 100)} hint={k >= 0.999 ? "Roots take all the water the crop needs" : `Crop transpires ${Math.round(k * 100)}% of its demand`} />
        <ul className="rz-layers" aria-label="Water by depth">
          {layers.slice(0, N).map((l) => (
            <li key={l.i} className={focus === l.i ? "is-focus" : undefined} onMouseEnter={() => setFocus(l.i)} onMouseLeave={() => setFocus(null)}>
              <span className="num">{num(l.topM, 2)}–{num(l.bottomM, 2)} m</span>
              <span className="rz-mini"><i className={`rz-mini--${state(l.water)}`} style={{ width: `${Math.round(l.water * 100)}%` }} /></span>
              <b className="num">{Math.round(l.water * 100)}%</b>
            </li>
          ))}
        </ul>
        <div className="rz-time">
          <button type="button" className="rz-play" aria-label={playing ? "Pause" : "Play the week"} onClick={() => { if (idx >= days.length - 1) setIdx(0); setPlaying((p) => !p); }}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <input type="range" min={0} max={days.length - 1} value={idx} onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)); }}
            aria-label="Day" aria-valuetext={dayLabel(day)} style={{ ["--rz-today" as string]: `${(Math.max(0, start) / Math.max(1, days.length - 1)) * 100}%` }} />
        </div>
        <p className="rz-note">{soil ? `${soil} · ` : ""}{crop ? `${crop} · ` : ""}{num(tawMm, 0)} mm available in the root zone. Depth split estimated from the water balance (40-30-20-10 root uptake).</p>
      </aside>
    </section>
  );
}

function Meter({ label, value, marker, markerLabel, hint }: { label: string; value: number; marker?: number; markerLabel?: string; hint?: string }) {
  return (
    <div className="rz-meter">
      <div className="rz-meter-top"><span>{label}</span><b className="num">{value}</b></div>
      <div className="rz-meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
        <i className="rz-meter-thumb" style={{ left: `${Math.max(0, Math.min(100, value))}%` }} />
        {marker != null && <i className="rz-meter-mark" style={{ left: `${marker}%` }} title={markerLabel} />}
      </div>
      <div className="rz-meter-scale"><span>High stress</span><span>No stress</span></div>
      {hint && <small className="rz-meter-hint">{hint}</small>}
    </div>
  );
}
