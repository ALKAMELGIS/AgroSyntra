import { Check, ChevronRight, ChevronsUpDown, Layers } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FieldT } from "@/lib/api";
import { INDEX_INFO, type FieldIndex } from "./indices";
import {
  MOISTURE_MAP_INDICES,
  VEGETATION_MAP_INDICES,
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
  { id: "field_name", label: "Field name" },
  { id: "crop", label: "Crop" },
  { id: "area", label: "Area (ha)" },
  { id: "none", label: "Off" },
];

type SubMenu = "vegetation" | "moisture" | "labels" | null;

export function MapLayerPicker({ field }: { field: FieldT }) {
  const { mapLayer, setMapLayer, fieldMapLabel, setFieldMapLabel, setActiveIndex, setIndexLayerVisible } = useWorkspace();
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
    () => LABEL_OPTIONS.find((o) => o.id === fieldMapLabel)?.label ?? "Field name",
    [fieldMapLabel],
  );

  const pickLayer = (layer: MapLayerSelection) => {
    setMapLayer(layer);
    if (layer.kind === "vegetation" || layer.kind === "moisture") {
      setActiveIndex(layer.index);
      setIndexLayerVisible(true);
    } else {
      setIndexLayerVisible(false);
    }
    setOpen(false);
    setSub(null);
  };

  const pickIndex = (_kind: "vegetation" | "moisture", index: FieldIndex) => {
    pickLayer(mapLayerForIndex(index));
  };

  const isSelected = (layer: MapLayerSelection): boolean => {
    if (layer.kind === "vegetation" || layer.kind === "moisture") {
      return (
        (mapLayer.kind === "vegetation" || mapLayer.kind === "moisture")
        && mapLayer.index === layer.index
      );
    }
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

          <div
            className={`map-layer-row ${sub === "vegetation" ? "sub-open" : ""}`}
            onMouseEnter={() => setSub("vegetation")}
          >
            <button
              type="button"
              className="map-layer-row-btn"
              aria-expanded={sub === "vegetation"}
              onClick={() => setSub((s) => (s === "vegetation" ? null : "vegetation"))}
            >
              <span>Vegetation</span>
              <ChevronRight size={16} aria-hidden />
            </button>
            {sub === "vegetation" && (
              <div className="map-layer-flyout" role="listbox" aria-label="Vegetation indices">
                {VEGETATION_MAP_INDICES.map((ix) => (
                  <button
                    key={ix}
                    type="button"
                    role="option"
                    aria-selected={isSelected({ kind: "vegetation", index: ix })}
                    className={isSelected({ kind: "vegetation", index: ix }) ? "selected" : undefined}
                    onClick={() => pickIndex("vegetation", ix)}
                  >
                    <span>{INDEX_INFO[ix].label}</span>
                    {isSelected({ kind: "vegetation", index: ix }) && <Check size={16} aria-hidden />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div
            className={`map-layer-row ${sub === "moisture" ? "sub-open" : ""}`}
            onMouseEnter={() => setSub("moisture")}
          >
            <button
              type="button"
              className="map-layer-row-btn"
              aria-expanded={sub === "moisture"}
              onClick={() => setSub((s) => (s === "moisture" ? null : "moisture"))}
            >
              <span>Moisture</span>
              <ChevronRight size={16} aria-hidden />
            </button>
            {sub === "moisture" && (
              <div className="map-layer-flyout" role="listbox" aria-label="Moisture indices">
                {MOISTURE_MAP_INDICES.map((ix) => (
                  <button
                    key={ix}
                    type="button"
                    role="option"
                    aria-selected={isSelected({ kind: "moisture", index: ix })}
                    className={isSelected({ kind: "moisture", index: ix }) ? "selected" : undefined}
                    onClick={() => pickIndex("moisture", ix)}
                  >
                    <span>{INDEX_INFO[ix].label}</span>
                    {isSelected({ kind: "moisture", index: ix }) && <Check size={16} aria-hidden />}
                  </button>
                ))}
              </div>
            )}
          </div>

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
            onMouseEnter={() => setSub("labels")}
          >
            <button
              type="button"
              className="map-layer-row-btn map-layer-row-btn-labels"
              aria-expanded={sub === "labels"}
              onClick={() => setSub((s) => (s === "labels" ? null : "labels"))}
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
