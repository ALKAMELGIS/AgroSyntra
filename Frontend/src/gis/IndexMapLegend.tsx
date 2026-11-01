/** Horizontal ramp (left=min) → vertical bar (bottom=min, top=max). */
function rampVerticalCss(ramp: string): string {
  return ramp.replace(/linear-gradient\s*\(\s*90deg\s*,/i, "linear-gradient(to top,");
}

/** Shared index ramp legend — vertical capsule on map/previews (reference UI). */
export function IndexMapLegend({
  title,
  ramp,
  labels,
  className,
}: {
  title?: string;
  ramp: string;
  labels: [string, string];
  className?: string;
}) {
  const rampV = rampVerticalCss(ramp);
  return (
    <div
      className={["gis-legend", "gis-legend--vertical", className].filter(Boolean).join(" ")}
      aria-hidden={title ? undefined : true}
    >
      {title ? <strong className="gis-legend-title">{title}</strong> : null}
      <span className="gis-legend-tick">{labels[1]}</span>
      <span className="gis-legend-ramp-v" style={{ background: rampV }} />
      <span className="gis-legend-tick">{labels[0]}</span>
    </div>
  );
}
