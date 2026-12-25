import { IndexFamilyTabs } from "./IndexFamilyTabs";
import { Check, ChevronDown, ChevronRight, Images, Layers, Play, Square } from "lucide-react";
import { LayerPanelTabs } from "./LayerPanelTabs";
import { useRef, useState, type ReactNode } from "react";
import { Floating } from "@/design-system/Floating";
import { IndexScale } from "@/gis/IndexScale";
import { INDEX_GROUPS, INDEX_INFO, indexClasses, indexFamily, indexChipCss, indexRampCss, type FieldIndex } from "./indices";

/** `mode`: the farm map shows every field in `index` ("farm", the default) or each field in its own view ("own"). */
export type FarmFill = { index: FieldIndex | null; contrast: boolean; detail?: 5 | 10 | 15; mode?: "farm" | "own" };

/** All fields in the farm index, or each field in its own index: shown once some field has a view of its own. */
function ShowMode({ fill, setFill, ownCount }: { fill: FarmFill; setFill: (f: FarmFill) => void; ownCount: number }) {
  if (!fill.index || (!ownCount && fill.mode !== "own")) return null;
  const own = fill.mode === "own";
  return (
    <div className="fmc-show" role="radiogroup" aria-label="On the farm map">
      <span className="fmc-show-h">On the farm map</span>
      <button type="button" role="radio" aria-checked={!own} className={!own ? "is-on" : undefined} onClick={() => setFill({ ...fill, mode: "farm" })}>
        <span>All fields in {INDEX_INFO[fill.index].label}</span>{!own && <Check size={15} aria-hidden />}
      </button>
      <button type="button" role="radio" aria-checked={own} className={own ? "is-on" : undefined} onClick={() => setFill({ ...fill, mode: "own" })}>
        <span>Each field its own index{ownCount ? ` · ${ownCount}` : ""}</span>{own && <Check size={15} aria-hidden />}
      </button>
    </div>
  );
}
export type FarmValue = "none" | "index" | "area" | "crop";

/** A map pill with its menu: closes on a click elsewhere or Escape. */
function Pill({ button, label, pressed, children }: { button: ReactNode; label: string; pressed?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="fmc-chip" ref={ref}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} aria-pressed={pressed} title={label}
        className={pressed ? "is-on" : undefined} onClick={() => setOpen((o) => !o)}>{button}</button>
      <Floating anchor={ref} open={open} onClose={() => setOpen(false)} className="ixd-menu fmc-menu" label={label}>{children(() => setOpen(false))}</Floating>
    </div>
  );
}

/** The phone's "Map layer" sheet, as farm apps lay it out: a tile per colour family (and No fill), the indices of the
 *  chosen family as chips, then the colour mode. The desktop menu's long lists stay hidden on the phone. */
function LayerSheet({ fill, setFill, value, setValue, close }: { fill: FarmFill; setFill: (f: FarmFill) => void; value: FarmValue; setValue: (v: FarmValue) => void; close: () => void }) {
  const ix = fill.index;
  const group = ix ? INDEX_GROUPS.find((g) => g.indices.includes(ix)) : null;
  return (
    <div className="fls">
      <b className="fls-title">Map layer</b>
      <div className="fls-tiles" role="radiogroup" aria-label="Map layer">
        <button type="button" role="radio" aria-checked={!ix} className={!ix ? "is-on" : undefined} onClick={() => setFill({ ...fill, index: null })}>
          <i className="fls-tile fls-tile--none" /><span>No fill</span>
        </button>
        {INDEX_GROUPS.filter((g) => g.indices.length).map((g) => (
          <button key={g.id} type="button" role="radio" aria-checked={group?.id === g.id} className={group?.id === g.id ? "is-on" : undefined}
            onClick={() => setFill({ ...fill, index: group?.id === g.id ? ix : g.indices[0] })}>
            <i className="fls-tile" style={{ background: indexRampCss(g.indices[0], false, "135deg") }} /><span>{g.label}</span>
          </button>
        ))}
      </div>
      {group && (
        <div className="fls-chips" role="radiogroup" aria-label={group.label}>
          {group.indices.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={k === ix} className={k === ix ? "is-on" : undefined} onClick={() => setFill({ ...fill, index: k })}>{INDEX_INFO[k].label}</button>
          ))}
        </div>
      )}
      {ix && (
        <div className="fls-modes" role="radiogroup" aria-label="Colour scale">
          {([[true, "Contrast", "Each field from its own low to high"], [false, "Classes", "One fixed scale for every field"]] as const).map(([c, t, d]) => (
            <button key={t} type="button" role="radio" aria-checked={fill.contrast === c} className={fill.contrast === c ? "is-on" : undefined} onClick={() => setFill({ ...fill, contrast: c })}>
              <i style={{ background: indexChipCss(ix) }} /><span><b>{t}</b><small>{d}</small></span>{fill.contrast === c && <Check size={16} />}
            </button>
          ))}
        </div>
      )}
      {/* phones keep only the layer pill on the map: the values written on fields and the basemap live here */}
      <div className="fls-row">
        <span>Label</span>
        <div className="fls-chips fls-chips--sm" role="radiogroup" aria-label="Values on fields">
          {([["none", "None"], ["index", ix ? INDEX_INFO[ix].label : "NDVI"], ["area", "Area"], ["crop", "Crop"]] as [FarmValue, string][]).map(([id, lbl]) => (
            <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? "is-on" : undefined} onClick={() => setValue(id)}>{lbl}</button>
          ))}
        </div>
      </div>
      <button type="button" className="fls-link" onClick={() => { close(); window.setTimeout(() => document.querySelector<HTMLButtonElement>(".gis-ctl-layers")?.click(), 0); }}>
        <Layers size={17} aria-hidden /><span>Basemap and map layers</span><ChevronRight size={16} className="wx-flip" aria-hidden />
      </button>
    </div>
  );
}

/** The farm map's controls in two small pills: the index that fills every field (with its colour scale and classes),
 *  and the number written on each field. */
export function FarmMapControls({ fill, setFill, value, setValue, counts, images, onPlay, ownCount = 0, mixed = 0 }: {
  fill: FarmFill; setFill: (f: FarmFill) => void; value: FarmValue; setValue: (v: FarmValue) => void;
  /** fields with a view of their own; `mixed`: how many indices the map shows when each field has its own (> 1: "Mixed") */
  ownCount?: number; mixed?: number;
  counts?: { filled: number; total: number; dropped: number };
  /** the images the map is calculated from: how many, and the strip that lists them */
  images?: { count: number; open: boolean; toggle: () => void };
  /** play the dates on the map */
  onPlay?: () => void;
}) {
  const ix = fill.index;
  const classes = ix && !fill.contrast ? indexClasses(ix) : null;
  return (
    <div className="fmc" role="toolbar" aria-label="Farm map">
      <Pill label="Map layer" button={<>
        {ix ? <span className="fmc-swatch" style={{ background: indexChipCss(ix) }} /> : <span className="fmc-swatch fmc-swatch--none" />}
        <b>{mixed > 1 ? "Mixed" : ix ? INDEX_INFO[ix].label : "Field boundaries"}</b>
        {mixed > 1 && <span className="fmc-mixed num">{mixed}</span>}
        <ChevronDown size={14} aria-hidden />
      </>}>
        {(close) => (
          <>
            <ShowMode fill={fill} setFill={setFill} ownCount={ownCount} />
            <LayerSheet fill={fill} setFill={setFill} value={value} setValue={setValue} close={close} />
            {/* desktop: one panel with Index · Map · Labels tabs, the same as on a field */}
            <div className="fmc-desk">
              <LayerPanelTabs initial={ix ? "index" : "map"} panes={{
                index: (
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
                          <div className="fmc-smooth" dir="ltr"><span className="num">Low</span><IndexScale ix={ix} contrast /><span className="num">High</span></div>
                        )}
                      </div>
                    )}
                    <IndexFamilyTabs value={ix} onPick={(k) => { setFill({ ...fill, index: k }); close(); }} />
                  </>
                ),
                map: (
                  <div className="lpt-list">
                    <button type="button" role="menuitemradio" aria-checked={!ix} className={!ix ? "is-on" : undefined} onClick={() => { setFill({ ...fill, index: null }); close(); }}>
                      <Square size={16} aria-hidden /><span>Field boundaries, no filling</span>{!ix && <Check size={15} aria-hidden />}
                    </button>
                    <button type="button" onClick={() => { close(); window.setTimeout(() => document.querySelector<HTMLButtonElement>(".gis-ctl-layers")?.click(), 0); }}>
                      <Layers size={16} aria-hidden /><span>Basemap and map layers</span><ChevronRight size={15} className="wx-flip" aria-hidden />
                    </button>
                  </div>
                ),
                labels: (
                  <div className="lpt-list" role="radiogroup" aria-label="Values on fields">
                    {([["none", "Without values"], ["index", ix ? `${INDEX_INFO[ix].label} · latest clear image` : "NDVI · latest clear image"], ["area", "Area (ha)"], ["crop", "Crop"]] as [FarmValue, string][]).map(([id, lbl]) => (
                      <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? "is-on" : undefined} onClick={() => { setValue(id); close(); }}>
                        <span>{lbl}</span>{value === id && <Check size={15} aria-hidden />}
                      </button>
                    ))}
                  </div>
                ),
              }} />
            </div>
          </>
        )}
      </Pill>
      {images && ix && (
        <div className="fmc-chip">
          <button type="button" className={`fmc-images${images.open ? " is-on" : ""}`} aria-pressed={images.open} onClick={images.toggle}
            aria-label="Images used in the calculation" title="Images used in the calculation">
            <Images size={16} aria-hidden />
            {images.count > 0 && <span className="fmc-badge num">{images.count > 99 ? "99+" : images.count}</span>}
          </button>
        </div>
      )}
      {onPlay && ix && (
        <div className="fmc-chip">
          <button type="button" className="fmc-play" onClick={onPlay} aria-label="Play the dates on the map" title="Play the dates on the map"><Play size={14} fill="currentColor" aria-hidden /></button>
        </div>
      )}
      {counts && ix && counts.dropped > 0 && <span className="fmc-alert">▼ {counts.dropped} field{counts.dropped > 1 ? "s" : ""} dropped</span>}
    </div>
  );
}
