/** Small animated drawings for the Home weather strip. Each one shows its own number: the drop fills to the humidity,
 * the wind lines move faster when it blows harder, vapour rises with ET₀, the sun sits where it is on today's arc.
 * Motion is slow and stops under "reduce motion". Decorative: every value is also written beside it. */

export type Sky = "sun" | "partly" | "cloud" | "rain" | "moon";

export function skyOf(cloud: number, rain: number, night: boolean): Sky {
  if (rain > 0.2) return "rain";
  if (cloud > 70) return "cloud";
  if (night) return "moon";
  return cloud > 25 ? "partly" : "sun";
}

const CLOUD = "M15 36h21a8 8 0 0 0 .6-16A11 11 0 0 0 15.4 22.5 7 7 0 0 0 15 36z";

/** The sky now: rays turn slowly, clouds drift, rain falls, the moon glows. */
export function SkyGlyph({ sky }: { sky: Sky }) {
  return (
    <svg className={`wg wg-sky is-${sky}`} viewBox="0 0 52 52" width="52" height="52" aria-hidden>
      {(sky === "sun" || sky === "partly") && (
        <g className="wg-sun" transform={sky === "partly" ? "translate(-6 -6)" : undefined}>
          <circle cx="26" cy="26" r="9" className="wg-sun-disc" />
          <g className="wg-rays">
            {Array.from({ length: 8 }, (_, i) => (
              <line key={i} x1="26" y1="10" x2="26" y2="13.5" transform={`rotate(${i * 45} 26 26)`} />
            ))}
          </g>
        </g>
      )}
      {sky === "moon" && <path className="wg-moon" d="M31 12a14 14 0 1 0 9 22A11 11 0 0 1 31 12z" />}
      {(sky === "partly" || sky === "cloud" || sky === "rain") && (
        <path className="wg-cloud" d={CLOUD} transform={sky === "partly" ? "translate(4 6)" : "translate(0 -2)"} />
      )}
      {sky === "cloud" && <path className="wg-cloud wg-cloud-2" d={CLOUD} transform="translate(-10 -12) scale(.62)" />}
      {sky === "rain" && (
        <g className="wg-rain">
          {[18, 26, 34].map((x, i) => <line key={x} x1={x} y1="38" x2={x - 2} y2="44" style={{ animationDelay: `${i * .35}s` }} />)}
        </g>
      )}
    </svg>
  );
}

/** A drop filled to the humidity, its surface moving. */
export function HumidityGlyph({ pct }: { pct: number }) {
  const p = Math.max(0, Math.min(100, pct));
  const top = 25 - (p / 100) * 19; // fill line in the drop (y 6 … 25)
  return (
    <svg className="wg wg-hum" viewBox="0 0 24 28" width="22" height="26" aria-hidden>
      <defs><clipPath id="wg-drop"><path d="M12 2C12 2 4 11.5 4 17.5a8 8 0 0 0 16 0C20 11.5 12 2 12 2z" /></clipPath></defs>
      <g clipPath="url(#wg-drop)">
        <g className="wg-wave" style={{ transform: `translateY(${top}px)` }}>
          <path d="M-12 1q3-2 6 0t6 0 6 0 6 0 6 0 6 0 6 0 6 0V30h-48z" />
        </g>
      </g>
      <path className="wg-drop-edge" d="M12 2C12 2 4 11.5 4 17.5a8 8 0 0 0 16 0C20 11.5 12 2 12 2z" />
    </svg>
  );
}

/** A small cloud; drops fall from it when it rained today. */
export function RainGlyph({ mm }: { mm: number }) {
  const wet = mm > 0.05;
  return (
    <svg className={`wg wg-rainy${wet ? " is-wet" : ""}`} viewBox="0 0 26 26" width="24" height="24" aria-hidden>
      <path className="wg-rcloud" d="M7 15h12a4.5 4.5 0 0 0 .3-9 6.2 6.2 0 0 0-11.8 1.6A3.8 3.8 0 0 0 7 15z" />
      {[9, 13, 17].map((x, i) => <line key={x} className="wg-rdrop" x1={x} y1="18" x2={x - 1} y2="21.5" style={{ animationDelay: `${i * .4}s` }} />)}
    </svg>
  );
}

/** Three gusts; the stronger the wind, the faster they run. */
export function WindGlyph({ ms }: { ms: number }) {
  const dur = Math.max(.9, 4.2 - Math.min(ms, 12) * .3); // calm ≈ 4 s, 10 m/s ≈ 1.2 s
  return (
    <svg className="wg wg-wind" viewBox="0 0 26 22" width="24" height="20" aria-hidden style={{ ["--wg-dur" as string]: `${dur}s` }}>
      <path d="M2 7h13a3 3 0 1 0-3-3" />
      <path d="M2 12h19a3 3 0 1 1-3 3" style={{ animationDelay: `${dur / 3}s` }} />
      <path d="M2 17h9" style={{ animationDelay: `${(2 * dur) / 3}s` }} />
    </svg>
  );
}

/** A leaf breathing out: wisps rise faster the higher ET₀ is. */
export function EtGlyph({ mm }: { mm: number }) {
  const dur = Math.max(1.6, 4 - Math.min(mm, 8) * .3);
  return (
    <svg className="wg wg-et" viewBox="0 0 24 26" width="22" height="24" aria-hidden style={{ ["--wg-dur" as string]: `${dur}s` }}>
      <path className="wg-leaf" d="M5 23c0-9 6-14 15-14 0 9-6 14-15 14z" />
      <path className="wg-vein" d="M6 22c3-4 6-7 11-10" />
      <path className="wg-wisp" d="M8 9c-1.5-2 1.5-3 0-5" />
      <path className="wg-wisp" d="M13 7c-1.5-2 1.5-3 0-5" style={{ animationDelay: `${dur / 2}s` }} />
    </svg>
  );
}

/** Today's arc from sunrise to sunset, the sun where it is now (below the line at night). */
export function SunArcGlyph({ rise, set, now }: { rise: Date; set: Date; now: Date }) {
  const t = (now.getTime() - rise.getTime()) / (set.getTime() - rise.getTime());
  const day = t >= 0 && t <= 1;
  const a = Math.PI * (1 - Math.max(0, Math.min(1, t)));
  const x = 16 + 12 * Math.cos(a);
  const y = 16 - 12 * Math.sin(a);
  return (
    <svg className={`wg wg-arc${day ? "" : " is-night"}`} viewBox="0 0 32 20" width="36" height="22" aria-hidden>
      <path className="wg-arc-path" d="M4 16a12 12 0 0 1 24 0" />
      {day && <path className="wg-arc-done" d="M4 16a12 12 0 0 1 24 0" pathLength={1} strokeDasharray={`${Math.max(0, Math.min(1, t))} 1`} />}
      <line className="wg-horizon" x1="1" y1="16" x2="31" y2="16" />
      {day ? <circle className="wg-arc-sun" cx={x} cy={y} r="2.6" /> : <circle className="wg-arc-sun is-down" cx="16" cy="18.5" r="1.6" />}
    </svg>
  );
}
