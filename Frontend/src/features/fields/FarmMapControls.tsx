import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { INDEX_GROUPS, INDEX_INFO, indexRampCss, type FieldIndex } from "./indices";

export type FarmFill = { index: FieldIndex | null; contrast: boolean };
export type FarmValue = "none" | "index" | "area" | "crop";

function Chip({ label, value, children }: { label: string; value: ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  return (
    <div className="fmc-chip" ref={ref}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="fmc-k">{label}:</span> <b>{value}</b> <ChevronDown size={13} />
      </button>
      {open && <div className="ixd-menu ixd-menu--down fmc-menu" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** OneSoil farm-map controls: "Filling" (live index for every field) and "Value" (number written on each field). */
export function FarmMapControls({ fill, setFill, value, setValue, counts }: {
  fill: FarmFill; setFill: (f: FarmFill) => void; value: FarmValue; setValue: (v: FarmValue) => void;
  counts?: { filled: number; total: number; dropped: number };
}) {
  const ix = fill.index;
  const fillLabel = ix ? `${fill.contrast ? "Contrasted " : ""}${INDEX_INFO[ix].label}` : "Field boundaries";
  const valueLabel = value === "none" ? "Without values" : value === "index" ? (ix ? INDEX_INFO[ix].label : "NDVI") : value === "area" ? "Area" : "Crop";
  return (
    <div className="fmc" role="toolbar" aria-label="Farm map">
      <Chip label="Filling" value={fillLabel}>
        {(close) => (
          <>
            <div className="ixd-mode" role="group" aria-label="Colour scale">
              <button type="button" aria-pressed={fill.contrast} onClick={() => setFill({ ...fill, contrast: true })}>Contrasted</button>
              <button type="button" aria-pressed={!fill.contrast} onClick={() => setFill({ ...fill, contrast: false })}>Absolute</button>
            </div>
            <div className="ixd-menu-group">
              <button type="button" role="menuitemradio" aria-checked={!ix} onClick={() => { setFill({ ...fill, index: null }); close(); }}>
                <span className="ixd-menu-ramp" style={{ background: "transparent", boxShadow: "inset 0 0 0 1.5px var(--text-3)" }} />
                <span className="ixd-menu-text"><b>Field boundaries</b><small>No filling</small></span>{!ix && <Check size={15} />}
              </button>
            </div>
            {INDEX_GROUPS.map((g) => (
              <div key={g.id} className="ixd-menu-group">
                <p>{g.label}</p>
                {g.indices.map((k) => (
                  <button key={k} type="button" role="menuitemradio" aria-checked={k === ix} onClick={() => { setFill({ ...fill, index: k }); close(); }}>
                    <span className="ixd-menu-ramp" style={{ background: indexRampCss(k) }} />
                    <span className="ixd-menu-text" title={`${INDEX_INFO[k].desc} · ${INDEX_INFO[k].formula}`}><b>{INDEX_INFO[k].label}</b></span>
                    {k === ix && <Check size={15} />}
                  </button>
                ))}
              </div>
            ))}
          </>
        )}
      </Chip>
      <Chip label="Value" value={valueLabel}>
        {(close) => (
          <div className="ixd-menu-group">
            {([["none", "Without values"], ["index", ix ? `${INDEX_INFO[ix].label} · latest clear image` : "NDVI · latest clear image"], ["area", "Area (ha)"], ["crop", "Crop"]] as [FarmValue, string][]).map(([id, lbl]) => (
              <button key={id} type="button" role="menuitemradio" aria-checked={value === id} onClick={() => { setValue(id); close(); }}>
                <span className="ixd-menu-text"><b>{lbl}</b></span>{value === id && <Check size={15} />}
              </button>
            ))}
          </div>
        )}
      </Chip>
      {counts && ix && counts.dropped > 0 && <span className="fmc-alert">▼ {counts.dropped} field{counts.dropped > 1 ? "s" : ""} dropped</span>}
    </div>
  );
}
