import { Check, ChevronRight, ChevronsUpDown, Layers, Lock } from "lucide-react";
import { useToast } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FieldT } from "@/lib/api";
import { INDEX_GROUPS, INDEX_INFO, featureOf, indexRampCss, pickBestObservation } from "./indices";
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

const LABEL_OPTIONS: { id: FieldMapLabel; label: string }[] = [
  { id: "name_area", label: "Name & area" },
  { id: "field_name", label: "Field name" },
  { id: "crop", label: "Crop" },
  { id: "area", label: "Area (ha)" },
  { id: "none", label: "Off" },
];

type SubMenu = "vegetation" | "chlorophyll" | "water" | "soil" | "labels" | null;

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
  const [sub, setSub] = useState<SubMenu>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSub(null);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const labelSummary = useMemo(
    () => LABEL_OPTIONS.find((o) => o.id === fieldMapLabel)?.label ?? "Name & area",
    [fieldMapLabel],
  );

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
    setSub(null);
  };

  const isSelected = (layer: MapLayerSelection): boolean => {
    if (isIndexLayer(layer)) return isIndexLayer(mapLayer) && mapLayer.index === layer.index;
    return mapLayer.kind === layer.kind;
  };

  const rowSelected = (kind: MapLayerSelection["kind"]) => mapLayer.kind === kind;

  return (
    <div className="map-layer-picker" ref={rootRef}>
      {open && (
        <div className="map-layer-menu" role="listbox" aria-label="Map layer">
          <p className="map-layer-menu-heading">Map layer</p>
          <button
            type="button"
            role="option"
            aria-selected={rowSelected("crop")}
            className={rowSelected("crop") ? "selected" : undefined}
            onClick={() => pickLayer({ kind: "crop" })}
          >
            <span>Crop</span>
            {rowSelected("crop") && <Check size={16} aria-hidden />}
          </button>
          <button
            type="button"
            role="option"
            aria-selected={rowSelected("productivity")}
            className={rowSelected("productivity") ? "selected" : undefined}
            onClick={() => pickLayer({ kind: "productivity" })}
          >
            <span>Productivity map</span>
            {rowSelected("productivity") && <Check size={16} aria-hidden />}
          </button>
          <button
            type="button"
            role="option"
            aria-selected={rowSelected("satellite")}
            className={rowSelected("satellite") ? "selected" : undefined}
            onClick={() => pickLayer({ kind: "satellite" })}
          >
            <span>Satellite image</span>
            {rowSelected("satellite") && <Check size={16} aria-hidden />}
          </button>

          <hr className="map-layer-divider" />

          {INDEX_GROUPS.map((g) => (
            <div key={g.id} className={`map-layer-row ${sub === g.id ? "sub-open" : ""}`} onPointerEnter={(e) => { if (e.pointerType === "mouse") setSub(g.id); }}>
              <button type="button" className="map-layer-row-btn" aria-expanded={sub === g.id} onClick={() => setSub(g.id)}>
                <span>{g.label}</span>
                <span className="map-layer-row-meta">
                  {isIndexLayer(mapLayer) && INDEX_INFO[mapLayer.index].group === g.id ? INDEX_INFO[mapLayer.index].label : ""}
                  <ChevronRight size={16} aria-hidden />
                </span>
              </button>
              {sub === g.id && (
                <div className="map-layer-flyout" role="listbox" aria-label={`${g.label} indices`}>
                  {g.indices.map((ix) => {
                    const on = isSelected(mapLayerForIndex(ix));
                    const lock = !has(featureOf(ix));
                    return (
                      <button key={ix} type="button" role="option" aria-selected={on} aria-disabled={lock || undefined} className={`${on ? "selected" : ""} ${lock ? "is-locked" : ""}`}
                        onClick={() => (lock ? toast(`${INDEX_INFO[ix].label} is included in the Basic plan and above — see Billing to upgrade`) : pickLayer(mapLayerForIndex(ix)))} title={`${INDEX_INFO[ix].desc} · ${INDEX_INFO[ix].formula}`}>
                        <span className="map-layer-ix"><span className="map-layer-ix-ramp" style={{ background: indexRampCss(ix) }} /><span>{INDEX_INFO[ix].label}</span></span>
                        {lock ? <Lock size={13} aria-label="Not in your plan" /> : on && <Check size={16} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

          <hr className="map-layer-divider" />

          <button
            type="button"
            role="option"
            aria-selected={rowSelected("yield")}
            className={rowSelected("yield") ? "selected" : undefined}
            onClick={() => pickLayer({ kind: "yield" })}
          >
            <span>Yield</span>
            {rowSelected("yield") && <Check size={16} aria-hidden />}
          </button>

          <hr className="map-layer-divider" />

          <button
            type="button"
            role="option"
            aria-selected={rowSelected("planting")}
            className={rowSelected("planting") ? "selected" : undefined}
            onClick={() => pickLayer({ kind: "planting" })}
          >
            <span>Planting date</span>
            {rowSelected("planting") && <Check size={16} aria-hidden />}
          </button>
          <button
            type="button"
            role="option"
            aria-selected={rowSelected("harvest")}
            className={rowSelected("harvest") ? "selected" : undefined}
            onClick={() => pickLayer({ kind: "harvest" })}
          >
            <span>Harvest date</span>
            {rowSelected("harvest") && <Check size={16} aria-hidden />}
          </button>

          <hr className="map-layer-divider" />

          <div
            className={`map-layer-row map-layer-row-labels ${sub === "labels" ? "sub-open" : ""}`}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") setSub("labels"); }}
          >
            <button
              type="button"
              className="map-layer-row-btn map-layer-row-btn-labels"
              aria-expanded={sub === "labels"}
              onClick={() => setSub("labels")}
            >
              <span>Labels</span>
              <span className="map-layer-row-meta">
                {labelSummary}
                <ChevronRight size={16} aria-hidden />
              </span>
            </button>
            {sub === "labels" && (
              <div className="map-layer-flyout" role="listbox" aria-label="Field labels">
                {LABEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={fieldMapLabel === opt.id}
                    className={fieldMapLabel === opt.id ? "selected" : undefined}
                    onClick={() => {
                      setFieldMapLabel(opt.id);
                      setSub(null);
                    }}
                  >
                    <span>{opt.label}</span>
                    {fieldMapLabel === opt.id && <Check size={16} aria-hidden />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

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
