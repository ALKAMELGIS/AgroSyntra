import { CalendarCheck, CalendarPlus, ChartColumn, ChevronsUpDown, EyeOff, Layers, Ruler, Satellite, Sprout, Tags, Type, Wheat } from "lucide-react";
import { IndexFamilyTabs } from "./IndexFamilyTabs";
import { useToast } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FieldT } from "@/lib/api";
import { INDEX_INFO, featureOf, pickBestObservation } from "./indices";
import { useFieldIndexObservations } from "./useFieldIndexObservations";
import {
  isIndexLayer,
  mapLayerForIndex,
  type FieldMapLabel,
  type MapLayerSelection,
  useWorkspace,
} from "./workspace";

function layerTitle(layer: MapLayerSelection): string {
  switch (layer.kind) {
    case "crop":
      return "Crop";
    case "productivity":
      return "Productivity map";
    case "satellite":
      return "Satellite image";
    case "vegetation":
      return INDEX_INFO[layer.index].label;
    case "moisture":
    case "soil":
      return INDEX_INFO[layer.index].label;
    case "yield":
      return "Yield";
    case "planting":
      return "Planting date";
    case "harvest":
      return "Harvest date";
    default:
      return "Map layer";
  }
}

// icons only (the name is the tooltip and the accessible name): the row fits without text running into text
const LABEL_OPTIONS: { id: FieldMapLabel; label: string; icon: typeof Sprout }[] = [
  { id: "name_area", label: "Name & area", icon: Tags },
  { id: "field_name", label: "Field name", icon: Type },
  { id: "crop", label: "Crop", icon: Sprout },
  { id: "area", label: "Area (ha)", icon: Ruler },
  { id: "none", label: "No labels", icon: EyeOff },
];

const BASE: { kind: "crop" | "productivity" | "satellite" | "yield" | "planting" | "harvest"; label: string; icon: typeof Sprout }[] = [
  { kind: "crop", label: "Crop", icon: Sprout },
  { kind: "satellite", label: "Satellite image", icon: Satellite },
  { kind: "productivity", label: "Productivity map", icon: ChartColumn },
  { kind: "yield", label: "Yield", icon: Wheat },
  { kind: "planting", label: "Planting date", icon: CalendarPlus },
  { kind: "harvest", label: "Harvest date", icon: CalendarCheck },
];

export function MapLayerPicker({ field }: { field: FieldT }) {
  const { has } = useAuth();
  const toast = useToast();
  const {
    mapLayer,
    setMapLayer,
    fieldMapLabel,
    setFieldMapLabel,
    setActiveIndex,
    setActiveObservation,
    setIndexLayerVisible,
  } = useWorkspace();
  const indexObs = useFieldIndexObservations(field.id);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // the menu stops above the field panel: its height is what is left of the map under it
  const [maxH, setMaxH] = useState(0);
  // when the field panel leaves too little map under the button, the menu is laid over the page (fixed, on top)
  const [over, setOver] = useState<{ top: number; left: number; maxH: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const fit = () => {
      const m = menuRef.current, map = rootRef.current?.closest<HTMLElement>(".ws-map-canvas, .maplibregl-map, .gis-map") ?? null;
      if (!m) return;
      const top = m.getBoundingClientRect().top;
      let bottom = Math.min(window.innerHeight, map ? map.getBoundingClientRect().bottom : window.innerHeight);
      // the field panel (dock) rises over the lower map: walk down the menu's column to the first thing that is not map
      const x = rootRef.current!.getBoundingClientRect().left + 24;
      {
        for (let y = top + 24; y < bottom; y += 8) {
          const el = document.elementFromPoint(x, y);
          // the map itself (its canvas, its own buttons) or this menu: keep going; anything else is the panel
          if (el && !m.contains(el) && !el.closest(".maplibregl-map, .map-layer-picker") && el !== map && !el.classList.contains("ws-map-canvas")) { bottom = y; break; }
        }
      }
      const room = Math.floor(bottom - top - 8);
      if (room >= 260) { setOver(null); setMaxH(room); return; }
      const t = rootRef.current!.getBoundingClientRect();
      setOver({ top: t.bottom + 8, left: t.left, maxH: Math.max(260, window.innerHeight - t.bottom - 20) });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pickLayer = (layer: MapLayerSelection) => {
    setMapLayer(layer);
    if (isIndexLayer(layer)) {
      const ix = layer.index;
      setActiveIndex(ix);
      setIndexLayerVisible(true);
      const immediate = pickBestObservation(indexObs.pick(ix).data, ix);
      setActiveObservation(immediate);
    } else {
      setIndexLayerVisible(false);
    }
    setOpen(false);
  };

  const rowSelected = (kind: MapLayerSelection["kind"]) => mapLayer.kind === kind;

  const menu = (
        <div className={`map-layer-menu${over ? " is-over" : ""}`} ref={menuRef} aria-label="Map layer"
          style={over ? { position: "fixed", top: over.top, left: over.left, maxHeight: over.maxH } : maxH ? { maxHeight: maxH } : undefined}>
          <p className="map-layer-menu-heading">Map layer</p>
          {/* the map layers as small tiles; then the index families as colour tabs and only that family's indices */}
          <div className="map-layer-base" role="radiogroup" aria-label="Map layers">
            {BASE.map(({ kind, label, icon: Icon }) => (
              <button key={kind} type="button" role="radio" aria-checked={rowSelected(kind)} aria-label={label} title={label} className={rowSelected(kind) ? "selected" : undefined} onClick={() => pickLayer({ kind } as MapLayerSelection)}>
                <Icon size={17} aria-hidden />
              </button>
            ))}
          </div>
          <IndexFamilyTabs
            value={isIndexLayer(mapLayer) ? mapLayer.index : null}
            onPick={(ix) => pickLayer(mapLayerForIndex(ix))}
            locked={(ix) => !has(featureOf(ix))}
            onLocked={(ix) => toast(`${INDEX_INFO[ix].label} is included in the Basic plan and above — see Billing to upgrade`)}
          />
          <div className="map-layer-labels">
            <small>Labels</small>
            <div className="map-layer-seg" role="radiogroup" aria-label="Field labels">
              {LABEL_OPTIONS.map((opt) => (
                <button key={opt.id} type="button" role="radio" aria-checked={fieldMapLabel === opt.id} aria-label={opt.label} title={opt.label} className={fieldMapLabel === opt.id ? "selected" : undefined} onClick={() => setFieldMapLabel(opt.id)}><opt.icon size={15} aria-hidden /></button>
              ))}
            </div>
          </div>
        </div>
  );

  return (
    <div className="map-layer-picker" ref={rootRef}>
      {/* laid over the page (portal) only when the field panel leaves too little map under the button */}
      {open && (over ? createPortal(menu, document.body) : menu)}

      <button
        type="button"
        className="map-layer-trigger"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((o) => !o)}
      >
        <Layers size={18} strokeWidth={2} aria-hidden />
        <span className="map-layer-trigger-text">
          <strong>{layerTitle(mapLayer)}</strong>
          <span>{field.name}</span>
        </span>
        <ChevronsUpDown size={16} className="map-layer-trigger-chev" aria-hidden />
      </button>
    </div>
  );
}
