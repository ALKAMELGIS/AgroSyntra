import { useEffect, useRef } from "react";
import { FARM, PIVOTS } from "./farm";

/* A real farm, live: Esri World Imagery (as in the app) with the pivots' real Sentinel-2 NDVI painted in
   behind each pivot arm as it turns. No vignette; the picture drifts slowly. */
const BASE = import.meta.env.BASE_URL;
const ESRI = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const TURN = [14, 18, 16]; // seconds a turn, per pivot

function wedge(cx: number, cy: number, r: number, a: number) {
  if (a >= Math.PI * 2 - 1e-3) return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  const s = -Math.PI / 2, e = s + a;
  return `M${cx},${cy}L${cx + r * Math.cos(s)},${cy + r * Math.sin(s)}A${r},${r} 0 ${a > Math.PI ? 1 : 0},1 ${cx + r * Math.cos(e)},${cy + r * Math.sin(e)}Z`;
}

export function PivotScene({ label }: { label: (p: { name: string; ndvi: number }) => string }) {
  const root = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = root.current;
    if (!svg) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const masks = PIVOTS.map((_, i) => svg.querySelector<SVGPathElement>(`#pv-w${i}`)!);
    const arms = PIVOTS.map((_, i) => svg.querySelector<SVGGElement>(`#pv-a${i}`)!);
    const draw = (t: number) => PIVOTS.forEach((p, i) => {
      // one turn paints the index, it stays for half a turn, then the next turn paints it again
      const cyc = (t / 1000 / TURN[i] + i * 0.37) % 1.5;
      const a = Math.min(cyc, 1) * Math.PI * 2;
      masks[i].setAttribute("d", wedge(p.cx, p.cy, p.r + 2, cyc > 1.42 ? 0 : a));
      arms[i].setAttribute("transform", `rotate(${(a * 180) / Math.PI} ${p.cx} ${p.cy})`);
    });
    if (reduce) { draw(TURN[0] * 999); PIVOTS.forEach((p, i) => masks[i].setAttribute("d", wedge(p.cx, p.cy, p.r + 2, 7))); return; }
    let raf = 0, on = false;
    const loop = (t: number) => { draw(t); raf = requestAnimationFrame(loop); };
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !on) { on = true; raf = requestAnimationFrame(loop); }
      if (!e.isIntersecting && on) { on = false; cancelAnimationFrame(raf); }
    });
    io.observe(svg);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, []);

  const { x0, y0, w, h } = FARM;
  const esri: [number, number][] = [];
  for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + h) / 256); ty++)
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + w) / 256); tx++) esri.push([tx, ty]);
  const ndvi: [number, number][] = [];
  for (let ty = Math.floor(y0 / 512); ty <= Math.floor((y0 + h) / 512); ty++)
    for (let tx = Math.floor(x0 / 512); tx <= Math.floor((x0 + w) / 512); tx++) ndvi.push([tx, ty]);

  return (
    <svg ref={root} className="pv" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        {PIVOTS.map((p, i) => (
          <clipPath key={i} id={`pv-c${i}`}><path id={`pv-w${i}`} d="" /></clipPath>
        ))}
      </defs>
      <g className="pv-drift">
        {esri.map(([tx, ty]) => <image key={`e${tx}-${ty}`} href={ESRI(16, tx, ty)} x={tx * 256 - x0} y={ty * 256 - y0} width="256.5" height="256.5" />)}
        {PIVOTS.map((p, i) => (
          <g key={p.name}>
            <g clipPath={`url(#pv-c${i})`} opacity=".86">
              {ndvi.map(([tx, ty]) => <image key={`n${tx}-${ty}`} href={`${BASE}story/farm/${tx}-${ty}.webp`} x={tx * 512 - x0} y={ty * 512 - y0} width="512" height="512" style={{ imageRendering: "auto" }} />)}
            </g>
            <polygon points={p.pts} fill="none" stroke="rgba(255,255,255,.85)" strokeWidth="2" />
            <g id={`pv-a${i}`}>
              <line x1={p.cx} y1={p.cy} x2={p.cx} y2={p.cy - p.r} stroke="#fff" strokeWidth="3" strokeLinecap="round" />
              <line x1={p.cx + 3} y1={p.cy + 3} x2={p.cx + 3} y2={p.cy - p.r + 3} stroke="rgba(0,0,0,.35)" strokeWidth="3" strokeLinecap="round" />
              {[0.25, 0.5, 0.75, 1].map((f) => <circle key={f} cx={p.cx} cy={p.cy - p.r * f} r="4.5" fill="#fff" />)}
            </g>
            <circle cx={p.cx} cy={p.cy} r="6" fill="#fff" />
          </g>
        ))}
      </g>
      {PIVOTS.map((p) => (
        <foreignObject key={p.name} x={p.cx - 150} y={p.cy + p.r * 0.4} width="300" height="56">
          <div className="pv-chip">{label(p)}</div>
        </foreignObject>
      ))}
    </svg>
  );
}
