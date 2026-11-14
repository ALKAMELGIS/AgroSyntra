import { Check, ChevronDown, Hash } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IndexScale } from "@/gis/IndexScale";
import { INDEX_GROUPS, INDEX_INFO, indexClasses, indexFamily, indexRampCss, type FieldIndex } from "./indices";

export type FarmFill = { index: FieldIndex | null; contrast: boolean };
export type FarmValue = "none" | "index" | "area" | "crop";

/** A map pill with its menu: closes on a click elsewhere or Escape. */
function Pill({ button, label, pressed, children }: { button: ReactNode; label: string; pressed?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [open]);
  return (
    <div className="fmc-chip" ref={ref}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} aria-pressed={pressed} title={label}
        className={pressed ? "is-on" : undefined} onClick={() => setOpen((o) => !o)}>{button}</button>
      {open && <div className="ixd-menu ixd-menu--down fmc-menu" role="menu" aria-label={label}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** The farm map's controls in two small pills: the index that fills every field (with its colour scale and classes),
 *  and the number written on each field. */
export function FarmMapControls({ fill, setFill, value, setValue, counts }: {
  fill: FarmFill; setFill: (f: FarmFill) => void; value: FarmValue; setValue: (v: FarmValue) => void;
  counts?: { filled: number; total: number; dropped: number };
}) {
  const ix = fill.index;
  const classes = ix && !fill.contrast ? indexClasses(ix) : null;
  return (
    <div className="fmc" role="toolbar" aria-label="Farm map">
      <Pill label="Filling" button={<>
        {ix ? <span className="fmc-swatch" style={{ background: indexRampCss(ix, fill.contrast) }} /> : <span className="fmc-swatch fmc-swatch--none" />}
        <b>{ix ? INDEX_INFO[ix].label : "Field boundaries"}</b>
        <ChevronDown size={14} aria-hidden />
      </>}>
        {(close) => (
          <>
            {ix && (
              <div className="fmc-scale">
                <div className="ixd-mode" role="group" aria-label="Colour scale">
                  <button type="button" aria-pressed={!fill.contrast} onClick={() => setFill({ ...fill, contrast: false })}>Classes</button>
                  <button type="button" aria-pressed={fill.contrast} onClick={() => setFill({ ...fill, contrast: true })}>Contrast</button>
                </div>
                {classes ? (
                  <ul className="fmc-classes" aria-label={indexFamily(ix).en}>
                    {[...classes].reverse().map((c) => (
                      <li key={c.en}><i style={{ background: c.color }} /><span>{c.en}</span>
                        <span className="num">{c.lo == null ? `< ${c.hi}` : c.hi == null ? `> ${c.lo}` : `${c.lo}–${c.hi}`}</span></li>
                    ))}
                  </ul>
                ) : (
                  <div className="fmc-smooth"><span className="num">Low</span><IndexScale ix={ix} contrast /><span className="num">High</span></div>
                )}
              </div>
            )}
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
      </Pill>
      <Pill label="Values on fields" pressed={value !== "none"} button={<Hash size={15} aria-hidden />}>
        {(close) => (
          <div className="ixd-menu-group">
            {([["none", "Without values"], ["index", ix ? `${INDEX_INFO[ix].label} · latest clear image` : "NDVI · latest clear image"], ["area", "Area (ha)"], ["crop", "Crop"]] as [FarmValue, string][]).map(([id, lbl]) => (
              <button key={id} type="button" role="menuitemradio" aria-checked={value === id} onClick={() => { setValue(id); close(); }}>
                <span className="ixd-menu-text"><b>{lbl}</b></span>{value === id && <Check size={15} />}
              </button>
            ))}
          </div>
        )}
      </Pill>
      {counts && ix && counts.dropped > 0 && <span className="fmc-alert">▼ {counts.dropped} field{counts.dropped > 1 ? "s" : ""} dropped</span>}
    </div>
  );
}
