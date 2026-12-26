import { Building2, Map as MapIcon, RadioTower, Tractor, Warehouse } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

/** each panel mounts its own bar: it starts where the last one was, so the line slides to the new tool */
let lastAt = 0;

const MODES = [
  { to: "/fields", label: "Fields", icon: MapIcon },
  { to: "/greenhouses", label: "Houses", icon: Warehouse },
  { to: "/sensors", label: "Sensors", icon: RadioTower },
  { to: "/fleet", label: "Fleet", icon: Tractor },
  { to: "/models", label: "3D", icon: Building2 },
] as const;

/** One map, three tools: the field list, the sensor stations and the fleet share the workspace map; this switches the side panel. */
export function WorkspaceModes() {
  const path = useLocation().pathname;
  const cur = path.startsWith("/greenhouses") ? "/greenhouses" : path.startsWith("/sensors") ? "/sensors" : path.startsWith("/fleet") ? "/fleet" : path.startsWith("/models") ? "/models" : "/fields";
  const at = Math.max(0, MODES.findIndex((m) => m.to === cur));
  const [shown, setShown] = useState(lastAt);
  useEffect(() => { const r = requestAnimationFrame(() => setShown(at)); lastAt = at; return () => cancelAnimationFrame(r); }, [at]);
  return (
    <nav className="wx-modes" aria-label="Map tools">
      {MODES.map(({ to, label, icon: Icon }) => (
        <Link key={to} to={to} className="wx-mode" title={to === "/models" ? "3D models (IFC)" : to === "/greenhouses" ? "Greenhouses" : label} aria-current={cur === to ? "page" : undefined}><Icon size={17} aria-hidden /><span>{label}</span></Link>
      ))}
      <i className="wx-modes-bar" aria-hidden style={{ ["--i" as string]: shown, ["--n" as string]: MODES.length }} />
    </nav>
  );
}
