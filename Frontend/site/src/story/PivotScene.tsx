import { useAfterFirstView } from "../motion/useAfterFirstView";
import { useEffect, useRef } from "react";
import { BLOCKS, FARM, PIVOTS, type Pivot } from "./farm";

/* A real pivot farm area, live: Esri World Imagery (as in the app) with one reading painted in behind each pivot arm as
   it turns. Every card shows the same farms; the reading is read from one Sentinel-2 pass (surface temperature from
   Landsat), see scripts/pivot-region.py. No vignette; the picture drifts slowly. */
export type SceneLayer = "map" | "ndvi" | "zones" | "ndre" | "ndmi" | "heat";

const BASE = import.meta.env.BASE_URL;
const ESRI = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const EZ = 15; // imagery zoom: FARM is in z16 pixels, so a z15 tile covers 512 of them
const turn = (k: number) => 13 + (k * 7) % 9; // seconds a turn, a little different per pivot

function wedge(cx: number, cy: number, r: number, a: number) {
  if (a >= Math.PI * 2 - 1e-3) return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  const s = -Math.PI / 2, e = s + a;
  return `M${cx},${cy}L${cx + r * Math.cos(s)},${cy + r * Math.sin(s)}A${r},${r} 0 ${a > Math.PI ? 1 : 0},1 ${cx + r * Math.cos(e)},${cy + r * Math.sin(e)}Z`;
}

/** Each other field: its outline and the box a sweep crosses (left to right, like a pass over the block). */
const BOX = BLOCKS.map((b) => {
  const xs = b.pts.map((q) => q[0]), ys = b.pts.map((q) => q[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), d: b.pts.map((q) => q.join(",")).join(" ") };
});

/** A few pivots to name: the largest, kept apart so their chips never touch. */
const LABELLED = (() => {
  const out: number[] = [];
  [...PIVOTS.keys()].sort((a, b) => PIVOTS[b].r - PIVOTS[a].r).forEach((k) => {
    const p = PIVOTS[k];
    if (out.length < 5 && p.cx > FARM.w * 0.12 && p.cx < FARM.w * 0.88 && p.cy > FARM.h * 0.12 && p.cy < FARM.h * 0.86
      && out.every((j) => Math.hypot(PIVOTS[j].cx - p.cx, PIVOTS[j].cy - p.cy) > 900)) out.push(k);
  });
  return new Set(out);
})();

/** Productivity zones as three classes (low · medium · high), one picture each, so the key can bring one forward. */
export const ZONE_CLASSES = [1, 2, 3] as const;

export function PivotScene({ layer, label, active = true, focus = 0 }: { layer: SceneLayer; label: (p: Pivot) => string; active?: boolean; focus?: number }) {
  const root = useRef<SVGSVGElement>(null);
  const go = useAfterFirstView();
  const id = `pv-${layer}`;
  useEffect(() => {
    const svg = root.current;
    if (!svg) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const masks = PIVOTS.map((_, i) => svg.querySelector<SVGPathElement>(`#${id}-w${i}`)!);
    const arms = PIVOTS.map((_, i) => svg.querySelector<SVGGElement>(`#${id}-a${i}`)!);
    const wipes = BLOCKS.map((_, i) => svg.querySelector<SVGRectElement>(`#${id}-b${i}`)!);
    const sweep = (t: number) => BLOCKS.forEach((_, i) => {
      const cyc = (t / 1000 / turn(i + 3) + i * 0.29) % 1.5;
      wipes[i]?.setAttribute("width", String(BOX[i].w * (cyc > 1.42 ? 0 : Math.min(cyc, 1))));
    });
    const draw = (t: number) => PIVOTS.forEach((p, i) => {
      // one turn paints the reading, it stays for half a turn, then the next turn paints it again
      const cyc = (t / 1000 / turn(i) + i * 0.37) % 1.5;
      const a = Math.min(cyc, 1) * Math.PI * 2;
      masks[i]?.setAttribute("d", wedge(p.cx, p.cy, p.r + 2, cyc > 1.42 ? 0 : a));
      arms[i]?.setAttribute("transform", `rotate(${(a * 180) / Math.PI} ${p.cx} ${p.cy})`);
    });
    if (reduce || !active) { BLOCKS.forEach((_, i) => wipes[i]?.setAttribute("width", String(BOX[i].w))); PIVOTS.forEach((p, i) => { masks[i]?.setAttribute("d", wedge(p.cx, p.cy, p.r + 2, 7)); arms[i]?.setAttribute("transform", `rotate(${(i * 47) % 360} ${p.cx} ${p.cy})`); }); return; }
    let raf = 0, on = false;
    const loop = (t: number) => { draw(t); sweep(t); raf = requestAnimationFrame(loop); };
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !on) { on = true; raf = requestAnimationFrame(loop); }
      if (!e.isIntersecting && on) { on = false; cancelAnimationFrame(raf); }
    });
    io.observe(svg);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [id, active]);

  const { x0, y0, w, h } = FARM;
  const s = 2 ** (16 - EZ), size = 256 * s;
  const esri: [number, number][] = [];
  for (let ty = Math.floor(y0 / size); ty <= Math.floor((y0 + h) / size); ty++)
    for (let tx = Math.floor(x0 / size); tx <= Math.floor((x0 + w) / size); tx++) esri.push([tx, ty]);
  const map = layer === "map";
  const zones = layer === "zones";
  const reading = (attrs: { transform?: string }) => !go ? null : zones
    ? ZONE_CLASSES.map((c) => <image key={c} className={`pv-z pv-z${c}`} href={`${BASE}story/farm/zones-c${c}.webp`} x="0" y="0" width={w} height={h} {...attrs} />)
    : <image href={`${BASE}story/farm/${layer}.webp`} x="0" y="0" width={w} height={h} {...attrs} />;

  return (
    <svg ref={root} className={`pv${map ? " pv-map" : ""}`} data-focus={zones && focus ? focus : undefined} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
      {!map && (
        <defs>
          {PIVOTS.map((_, i) => <clipPath key={i} id={`${id}-c${i}`}><path id={`${id}-w${i}`} d="" /></clipPath>)}
          {BOX.map((b, i) => <clipPath key={`b${i}`} id={`${id}-p${i}`}><polygon points={b.d} /></clipPath>)}
          {BOX.map((b, i) => <clipPath key={`s${i}`} id={`${id}-s${i}`}><rect id={`${id}-b${i}`} x={b.x} y={b.y} width={b.w} height={b.h} /></clipPath>)}
        </defs>
      )}
      {esri.map(([tx, ty]) => <image key={`e${tx}-${ty}`} href={ESRI(EZ, tx, ty)} x={tx * size - x0} y={ty * size - y0} width={size + 1} height={size + 1} />)}
      {PIVOTS.map((p, i) => (
        <g key={p.name}>
          {!map && (
            <g clipPath={`url(#${id}-c${i})`}>
              {reading({ transform: `translate(${p.cx} ${p.cy}) scale(${p.r / p.s[2]}) translate(${-p.s[0]} ${-p.s[1]})` })}
            </g>
          )}
          <circle className="pv-ring" cx={p.cx} cy={p.cy} r={p.r} pathLength={100} />
          <g id={`${id}-a${i}`} className="pv-arm">
            <line x1={p.cx} y1={p.cy} x2={p.cx} y2={p.cy - p.r} />
            {[0.25, 0.5, 0.75, 1].map((f) => <circle key={f} cx={p.cx} cy={p.cy - p.r * f} r="11" />)}
          </g>
          <circle cx={p.cx} cy={p.cy} r="15" fill="#fff" />
        </g>
      ))}
      {BOX.map((b, i) => (
        <g key={`blk${i}`}>
          {!map && (
            <g clipPath={`url(#${id}-p${i})`}>
              <g clipPath={`url(#${id}-s${i})`}>{reading({})}</g>
            </g>
          )}
          <polygon className="pv-ring" points={b.d} pathLength={100} />
        </g>
      ))}
      {PIVOTS.map((p, k) => LABELLED.has(k) && (
        <foreignObject key={p.name} x={p.cx - 400} y={p.cy + p.r * 0.36} width="800" height="130">
          <div className="pv-chip">{label(p)}</div>
        </foreignObject>
      ))}
    </svg>
  );
}
