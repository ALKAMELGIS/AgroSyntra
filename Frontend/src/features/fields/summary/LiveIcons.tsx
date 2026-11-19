import { useId } from "react";

/**
 * Small 3D icons for the field's Status bar. Each one is drawn from the field's latest reading, so it shows the field
 * as it is: the drop fills to the soil water level, the leaf takes the colour of the NDVI, the crop badge has as many
 * rate zones as the VRA potential supports, and the sky is the weather right now. Motion lives in gauges.css and stops
 * when the device asks for reduced motion.
 */
const DROP = "M24 3C24 3 38 19 38 29a14 14 0 0 1-28 0C10 19 24 3 24 3z";
const LEAF = "M8 42C8 20 22 6 42 5c0 22-14 37-34 37z";
const CLOUD = "M13 34h22a8 8 0 0 0 1-15.9A11 11 0 0 0 15 16a9 9 0 0 0-2 18z";
const RAYS = "M24 1v8M24 39v8M1 24h8M39 24h8M7.7 7.7l5.6 5.6M34.7 34.7l5.6 5.6M7.7 40.3l5.6-5.6M34.7 13.3l5.6-5.6";

const useUid = () => useId().replace(/[^a-zA-Z0-9]/g, "");
const Svg = ({ children, kind, ...rest }: { children: React.ReactNode; kind: string } & React.SVGProps<SVGSVGElement>) => (
  <svg className="sg-icon" data-kind={kind} viewBox="0 0 48 48" width="26" height="26" aria-hidden {...rest}>{children}</svg>
);

/** Soil water: a glass drop filled to the level of the root zone. */
export function SoilDrop({ pct }: { pct: number | null }) {
  const id = useUid();
  const f = pct == null ? 0 : Math.max(0, Math.min(1, pct / 100));
  const y = (43 - 40 * f).toFixed(1);
  return (
    <Svg kind="soil" data-level={pct == null ? "" : Math.round(f * 100)}>
      <defs>
        <clipPath id={`c${id}`}><path d={DROP} /></clipPath>
        <linearGradient id={`w${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#74C0FC" /><stop offset="1" stopColor="#1864AB" /></linearGradient>
      </defs>
      <ellipse className="sgi-shadow" cx="24" cy="46" rx="10" ry="2.4" fill="#0E1210" opacity="0.18" />
      <g className="sgi-bob">
        <path d={DROP} fill="#EEF6FF" stroke={pct == null ? "#AAB4AE" : "#74C0FC"} strokeWidth="1.6" />
        {pct != null && <g clipPath={`url(#c${id})`}><path className="sgi-wave" d={`M0 ${y} q4 -2.2 8 0 t8 0 t8 0 t8 0 t8 0 t8 0 t8 0 t8 0 V48 H0z`} fill={`url(#w${id})`} /></g>}
        <ellipse cx="18.5" cy="26" rx="3" ry="6.5" fill="#FFFFFF" opacity="0.7" transform="rotate(20 18.5 26)" />
      </g>
    </Svg>
  );
}

/** NDVI: a leaf whose colour follows the reading, from dry gold to deep green. */
const LEAF_TONES: [number, string[]][] = [
  [0.3, ["#5C4310", "#B08900", "#E9C46A"]],
  [0.45, ["#4B5A12", "#8FA21F", "#D3E07A"]],
  [0.65, ["#0F5A2A", "#2F9E44", "#A9E34B"]],
  [9, ["#08401C", "#1E7B34", "#69DB7C"]],
];
export function VigourLeaf({ ndvi }: { ndvi: number | null }) {
  const id = useUid();
  const tone = ndvi == null ? ["#7A847F", "#AAB4AE", "#D5DBD8"] : LEAF_TONES.find(([max]) => ndvi < max)![1];
  return (
    <Svg kind="ndvi">
      <defs><linearGradient id={`l${id}`} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor={tone[0]} /><stop offset="0.5" stopColor={tone[1]} /><stop offset="1" stopColor={tone[2]} /></linearGradient></defs>
      <ellipse cx="22" cy="46" rx="11" ry="2.2" fill="#0E1210" opacity="0.15" />
      <g className={ndvi == null ? undefined : "sgi-sway"}>
        <path d={LEAF} fill={`url(#l${id})`} />
        <path d="M8 42C16 30 26 18 38 9" fill="none" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
        <path d="M17 31l-1-8M23 24l-1-8M29 18l-1-6M20 28l8 1M26 21l8 0" stroke="#FFFFFF" strokeWidth="1" strokeLinecap="round" opacity="0.35" />
        <path d="M13 30C15 20 23 12 33 9" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" opacity="0.25" />
      </g>
    </Svg>
  );
}

/** How many rate zones the VRA potential supports: one rate when the field is even. */
export const vraZones = (pct: number | null) => (pct == null ? 0 : pct < 35 ? 1 : pct < 70 ? 2 : 3);
const ZONES: Record<number, { d: string; fill: string }[]> = {
  0: [{ d: "M0 0H48V48H0z", fill: "#C9CFCB" }],
  1: [{ d: "M0 0H48V48H0z", fill: "#2F9E44" }],
  2: [{ d: "M0 0H48L0 48z", fill: "#FAB005" }, { d: "M48 0V48H0z", fill: "#2F9E44" }],
  3: [{ d: "M0 0H30L0 30z", fill: "#E8590C" }, { d: "M30 0H48V18L18 48H0V30z", fill: "#FAB005" }, { d: "M48 18V48H18z", fill: "#2F9E44" }],
};
const GRAINS = [[0, 0, 0], [-2, 4, -30], [2, 6, 30], [-2, 9, -30], [2, 11, 30], [-2, 14, -30], [2, 16, 30]];

/** VRA potential: a round crop badge split into the zones a variable rate would treat differently. */
export function VraBadge({ pct, live }: { pct: number | null; live: boolean }) {
  const id = useUid();
  const n = vraZones(pct);
  return (
    <Svg kind="vra" data-zones={n}>
      <defs>
        <clipPath id={`c${id}`}><circle cx="24" cy="24" r="21" /></clipPath>
        <radialGradient id={`g${id}`} cx="35%" cy="28%" r="80%">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.45" /><stop offset="0.55" stopColor="#FFFFFF" stopOpacity="0" /><stop offset="1" stopColor="#000000" stopOpacity="0.3" />
        </radialGradient>
        <g id={`s${id}`}>
          <path d="M0 40V2" stroke="#B07D1A" strokeWidth="1.3" strokeLinecap="round" />
          {GRAINS.map(([x, y, r], i) => <ellipse key={i} cx={x} cy={y} rx="1.4" ry="2.6" transform={`rotate(${r} ${x} ${y})`} fill="#FFE066" stroke="#B8860B" strokeWidth="0.5" />)}
        </g>
      </defs>
      <ellipse cx="24" cy="47" rx="13" ry="2" fill="#0E1210" opacity="0.18" />
      <g clipPath={`url(#c${id})`}>
        {ZONES[n].map((z, i) => <path key={i} className={n > 1 ? `sgi-zone sgi-d${i}` : undefined} d={z.d} fill={z.fill} />)}
        {n > 0 && [[15, 16], [24, 10], [33, 15]].map(([x, y], i) => <use key={i} className={`sgi-stalk sgi-d${i}`} href={`#s${id}`} x={x} y={y} />)}
        <circle cx="24" cy="24" r="21" fill={`url(#g${id})`} />
      </g>
      <circle cx="24" cy="24" r="21" fill="none" stroke="#0E1210" strokeOpacity="0.18" />
      <path d="M10 12a17 17 0 0 1 14-6" fill="none" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
      {live && <circle className="sgi-live" cx="41" cy="7" r="4.5" fill="#12B76A" stroke="#FFFFFF" strokeWidth="1.6" />}
    </Svg>
  );
}

export type Sky = "sun" | "cloud" | "rain" | "wind";

/** Weather now: the sky as it is (sun, cloud, rain or wind). */
export function SkyNow({ sky }: { sky: Sky }) {
  const id = useUid();
  const sun = (cx: number, cy: number, r: number) => (
    <>
      <defs><radialGradient id={`s${id}`} cx="40%" cy="38%" r="65%"><stop offset="0" stopColor="#FFF9DB" /><stop offset="0.45" stopColor="#FCC419" /><stop offset="1" stopColor="#E8590C" /></radialGradient></defs>
      <circle className="sgi-glow" cx={cx} cy={cy} r={r} fill={`url(#s${id})`} />
    </>
  );
  const cloud = (top: string, bottom: string, dy = 0) => (
    <>
      <defs><linearGradient id={`c${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={top} /><stop offset="1" stopColor={bottom} /></linearGradient></defs>
      <g className="sgi-drift"><path d={CLOUD} transform={`translate(0 ${dy})`} fill={`url(#c${id})`} stroke="#868E96" strokeOpacity="0.35" /></g>
    </>
  );
  return (
    <Svg kind="sky" data-sky={sky}>
      {sky === "sun" && <>
        <g className="sgi-spin"><path d={RAYS} stroke="#F59F00" strokeWidth="3.2" strokeLinecap="round" /></g>
        {sun(24, 24, 12)}
        <ellipse cx="20" cy="19.5" rx="4.5" ry="3" fill="#FFFFFF" opacity="0.55" />
      </>}
      {sky === "cloud" && <>{sun(31, 14, 9)}{cloud("#FFFFFF", "#ADB5BD", 4)}</>}
      {sky === "rain" && <>{cloud("#DEE2E6", "#6C757D", -2)}<path className="sgi-rain" d="M18 36l-2 6M26 36l-2 6M34 36l-2 6" stroke="#339AF0" strokeWidth="2.2" strokeLinecap="round" /></>}
      {sky === "wind" && <g stroke="#7A9CB8" strokeWidth="2.6" strokeLinecap="round" fill="none">
        <path className="sgi-gust" d="M4 16h26a5 5 0 1 0-5-5" />
        <path className="sgi-gust sgi-d1" d="M4 26h34a5 5 0 1 1-5 5" />
        <path className="sgi-gust sgi-d2" d="M8 36h18" />
      </g>}
    </Svg>
  );
}
