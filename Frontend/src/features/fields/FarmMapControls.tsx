import { Check, ChevronDown, ChevronRight, Images, Layers, Play, Square } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Floating } from "@/design-system/Floating";
import { INDEX_GROUPS, INDEX_INFO, indexChipCss, indexRampCss, type FieldIndex } from "./indices";

/** The farm map shows every field in `index`: the button, the fields and the legend always agree (a field's own view
 *  shows when it is opened). */
export type FarmFill = { index: FieldIndex | null; contrast: boolean; detail?: 5 | 10 | 15 };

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

/** The indices most farms use, one per meaning; the others are under "More indices". */
const EVERYDAY: FieldIndex[] = ["ndvi", "ndre", "ndmi", "mndwi", "bsi"];
const MEANING: Partial<Record<FieldIndex, string>> = { ndvi: "Vegetation", ndre: "Chlorophyll", ndmi: "Canopy water", mndwi: "Open water", bsi: "Bare soil" };

/** Option 2: a short menu — Classes / Contrast, five indices named by what they show, More indices, then labels and
 *  the basemap on one quiet line. The class list lives in the map's legend. */
function SimpleLayerMenu({ fill, setFill, value, setValue, close }: { fill: FarmFill; setFill: (f: FarmFill) => void; value: FarmValue; setValue: (v: FarmValue) => void; close: () => void }) {
  const ix = fill.index;
  const [more, setMore] = useState(!!ix && !EVERYDAY.includes(ix));
  const [labels, setLabels] = useState(false);
  const pick = (k: FieldIndex | null) => { setFill({ ...fill, index: k }); close(); };
  const row = (k: FieldIndex, meaning?: string) => (
    <button key={k} type="button" role="menuitemradio" aria-checked={k === ix} className={`slm-ix${k === ix ? " is-on" : ""}`} onClick={() => pick(k)}>
      <i style={{ background: indexRampCss(k) }} aria-hidden /><b>{INDEX_INFO[k].label}</b><span>{meaning ?? INDEX_INFO[k].desc}</span>{k === ix && <Check size={15} aria-hidden />}
    </button>
  );
  return (
    <div className="fmc-desk slm">
      {ix && (
        <div className="ixd-mode" role="group" aria-label="Colour scale">
          <button type="button" aria-pressed={!fill.contrast} onClick={() => setFill({ ...fill, contrast: false })}>Classes</button>
          <button type="button" aria-pressed={fill.contrast} onClick={() => setFill({ ...fill, contrast: true })}>Contrast</button>
        </div>
      )}
      <div className="slm-list" role="menu" aria-label="Index">
        {EVERYDAY.filter((k) => INDEX_INFO[k]).map((k) => row(k, MEANING[k]))}
        {!more ? (
          <button type="button" className="slm-more" onClick={() => setMore(true)}>More indices<ChevronRight size={14} className="wx-flip" aria-hidden /></button>
        ) : (
          <div className="slm-all">
            {INDEX_GROUPS.filter((g) => g.indices.some((k) => !EVERYDAY.includes(k))).map((g) => (
              <div key={g.id}>
                <p className="slm-h">{g.label}</p>
                {g.indices.filter((k) => !EVERYDAY.includes(k)).map((k) => row(k))}
              </div>
            ))}
            <button type="button" role="menuitemradio" aria-checked={!ix} className={`slm-ix${!ix ? " is-on" : ""}`} onClick={() => pick(null)}>
              <Square size={14} aria-hidden /><b>No fill</b><span>Field boundaries</span>{!ix && <Check size={15} aria-hidden />}
            </button>
          </div>
        )}
      </div>
      <div className="slm-foot">
        <button type="button" aria-expanded={labels} onClick={() => setLabels(!labels)}>Labels<ChevronDown size={13} aria-hidden /></button>
        <button type="button" onClick={() => { close(); window.setTimeout(() => document.querySelector<HTMLButtonElement>(".gis-ctl-layers")?.click(), 0); }}>Basemap<ChevronRight size={13} className="wx-flip" aria-hidden /></button>
      </div>
      {labels && (
        <div className="slm-labels" role="radiogroup" aria-label="Values on fields">
          {([["none", "None"], ["index", ix ? INDEX_INFO[ix].label : "NDVI"], ["area", "Area"], ["crop", "Crop"]] as [FarmValue, string][]).map(([id, lbl]) => (
            <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? "is-on" : undefined} onClick={() => setValue(id)}>{lbl}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The farm map's controls in two small pills: the index that fills every field (with its colour scale and classes),
 *  and the number written on each field. */
export function FarmMapControls({ fill, setFill, value, setValue, counts, images, onPlay, selected = 0, selection }: {
  fill: FarmFill; setFill: (f: FarmFill) => void; value: FarmValue; setValue: (v: FarmValue) => void;
  /** fields ticked in the list (the map's scope) and their actions menu */
  selected?: number; selection?: ReactNode;
  counts?: { filled: number; total: number; dropped: number };
  /** the images the map is calculated from: how many, and the strip that lists them */
  images?: { count: number; open: boolean; toggle: () => void };
  /** play the dates on the map */
  onPlay?: () => void;
}) {
  const ix = fill.index;
  return (
    <div className="fmc" role="toolbar" aria-label="Farm map">
      <Pill label="Map layer" button={<>
        {ix ? <span className="fmc-swatch" style={{ background: indexChipCss(ix) }} /> : <span className="fmc-swatch fmc-swatch--none" />}
        <b>{ix ? INDEX_INFO[ix].label : "Field boundaries"}</b>
        {selected > 0 && ix && <span className="fmc-sel num">{selected} selected</span>}
        <ChevronDown size={14} aria-hidden />
      </>}>
        {(close) => (
          <>
            <LayerSheet fill={fill} setFill={setFill} value={value} setValue={setValue} close={close} />
            {/* desktop: Classes / Contrast, the everyday indices by meaning, the rest one click away */}
            <SimpleLayerMenu fill={fill} setFill={setFill} value={value} setValue={setValue} close={close} />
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
      {selection}
      {counts && ix && counts.dropped > 0 && <span className="fmc-alert">▼ {counts.dropped} field{counts.dropped > 1 ? "s" : ""} dropped</span>}
    </div>
  );
}
