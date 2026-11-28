import { Building2, Map as MapIcon, RadioTower, Tractor, Warehouse } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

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
  return (
    <nav className="wx-modes" aria-label="Map tools">
      {MODES.map(({ to, label, icon: Icon }) => (
        <Link key={to} to={to} className="wx-mode" title={to === "/models" ? "3D models (IFC)" : to === "/greenhouses" ? "Greenhouses" : label} aria-current={cur === to ? "page" : undefined}><Icon size={15} aria-hidden /><span>{label}</span></Link>
      ))}
    </nav>
  );
}
