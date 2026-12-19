import { CalendarCheck, CalendarPlus, ChartColumn, Check, Play, ChevronDown, EyeOff, Ruler, Satellite, Sprout, Tags, Type, Wheat } from "lucide-react";
import { LayerPanelTabs } from "./LayerPanelTabs";
import { IndexFamilyTabs } from "./IndexFamilyTabs";
import { useToast } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FieldT } from "@/lib/api";
import { INDEX_INFO, featureOf, indexChipCss, pickBestObservation } from "./indices";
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

export function MapLayerPicker({ field, onPlay }: { field: FieldT; onPlay?: { count: number; preparing: boolean; start: () => void } }) {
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

  const ix = isIndexLayer(mapLayer) ? mapLayer.index : null;
  const base = BASE.find((b) => b.kind === mapLayer.kind);
  const menu = (
        <div className={`map-layer-menu${over ? " is-over" : ""}`} ref={menuRef} aria-label="Map layer"
          style={over ? { position: "fixed", top: over.top, left: over.left, maxHeight: over.maxH } : maxH ? { maxHeight: maxH } : undefined}>
          <LayerPanelTabs initial={ix ? "index" : "map"} panes={{
            index: (
              <IndexFamilyTabs
                value={ix}
                onPick={(k) => pickLayer(mapLayerForIndex(k))}
                locked={(k) => !has(featureOf(k))}
                onLocked={(k) => toast(`${INDEX_INFO[k].label} is included in the Basic plan and above — see Billing to upgrade`)}
              />
            ),
            map: (
              <div className="lpt-grid" role="radiogroup" aria-label="Map layers">
                {BASE.map(({ kind, label, icon: Icon }) => (
                  <button key={kind} type="button" role="radio" aria-checked={rowSelected(kind)} className={rowSelected(kind) ? "is-on" : undefined} onClick={() => pickLayer({ kind } as MapLayerSelection)}>
                    <Icon size={18} aria-hidden /><span>{label}</span>
                  </button>
                ))}
              </div>
            ),
            labels: (
              <div className="lpt-list" role="radiogroup" aria-label="Field labels">
                {LABEL_OPTIONS.map((opt) => (
                  <button key={opt.id} type="button" role="radio" aria-checked={fieldMapLabel === opt.id} className={fieldMapLabel === opt.id ? "is-on" : undefined} onClick={() => setFieldMapLabel(opt.id)}>
                    <opt.icon size={16} aria-hidden /><span>{opt.label}</span>{fieldMapLabel === opt.id && <Check size={15} aria-hidden />}
                  </button>
                ))}
              </div>
            ),
          }} />
        </div>
  );

  return (
    <div className="map-layer-picker" ref={rootRef}>
      {/* laid over the page (portal) only when the field panel leaves too little map under the button */}
      {open && (over ? createPortal(menu, document.body) : menu)}

      {/* the same pill as the farm map: the layer's colour or icon, its name, a caret; the field's name lives in the field panel */}
      <div className="fmc-chip map-layer-pill">
        <button type="button" aria-expanded={open} aria-haspopup="menu" aria-label={`Map layer: ${layerTitle(mapLayer)}`} title="Map layer" onClick={() => setOpen((o) => !o)}>
          {ix ? <span className="fmc-swatch" style={{ background: indexChipCss(ix) }} /> : base ? <base.icon size={15} aria-hidden /> : null}
          <b>{layerTitle(mapLayer)}</b>
          <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      {onPlay && onPlay.count > 1 && (
        <div className="fmc-chip map-layer-pill">
          <button type="button" className="fmc-play" onClick={onPlay.start} disabled={onPlay.preparing} aria-label="Play the dates on the map" title="Play the dates on the map"><Play size={14} fill="currentColor" aria-hidden /></button>
        </div>
      )}
    </div>
  );
}
