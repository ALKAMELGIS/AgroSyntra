import { Check, ChevronDown, MoreHorizontal, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { INDEX_GROUPS, INDEX_INFO, indexChipCss, type FieldIndex } from "../indices";

/* Chart options of the index card (the ⋯ menu): what the user turns on is kept in this browser.
   - Period strip: a small overview under the line with a window to drag — the chart shows that window.
   - Compare indices: more indices on the same line chart, picked from a list grouped like the layer picker.
   - Most of the field (10–90 %): the band around the line.
   - Estimated days: the days between two clear dates in the heatmap and 3D views. */

export type IxOpts = { strip: boolean; compare: boolean; with: FieldIndex[]; band: boolean; est: boolean; seasons: boolean; cv: boolean; shares: boolean };
const OPTS0: IxOpts = { strip: false, compare: false, with: [], band: true, est: true, seasons: false, cv: false, shares: false };
const KEY = "ags.ixOpts";
export const MAX_COMPARE = Infinity; // every index can be compared
/** Line colours of compared indices, in the order they were picked: distinct hues, none green, so the main index
    (drawn in its own class colours) stays the one you read first. */
const HUES = ["#2E7FC0", "#C9772E", "#8A5CB8", "#B23A6E", "#2F9C95", "#5B6BD5", "#A0522D", "#D4A017", "#6D8B3A", "#C2185B", "#00838F", "#7E57C2"];
/** The colour of the i-th compared index: the twelve hues, then the same hues again a shade darker. */
export const compareColor = (i: number) => shade(HUES[i % HUES.length], Math.floor(i / HUES.length));
function shade(hex: string, step: number) {
  if (!step) return hex;
  const f = Math.max(0.35, 1 - 0.25 * step), n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f).toString(16).padStart(2, "0"));
  return `#${c.join("")}`;
}

export function useIxOpts(): [IxOpts, (p: Partial<IxOpts>) => void] {
  const [o, setO] = useState<IxOpts>(() => { try { return { ...OPTS0, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return OPTS0; } });
  return [o, (p) => setO((cur) => { const n = { ...cur, ...p }; try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* private mode */ } return n; })];
}

/** Closes a popover on a click outside it or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    // Escape closes this menu only: caught first (capture) so the field panel behind it stays open
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
    document.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down); window.removeEventListener("keydown", key, true); };
  }, [open, close]);
  return ref;
}

function Toggle({ on, label, hint, disabled, onChange }: { on: boolean; label: string; hint?: string; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className="ixo-row" disabled={disabled} onClick={() => onChange(!on)}>
      <span className="ixo-tx"><span>{label}</span>{hint && <small>{hint}</small>}</span>
      <span className={`ixo-tg${on ? " is-on" : ""}`} aria-hidden />
    </button>
  );
}

export function IndexChartOptions({ ix, opts, set, has, view }: {
  ix: FieldIndex; opts: IxOpts; set: (p: Partial<IxOpts>) => void; has: (k: FieldIndex) => boolean; view: "table" | "line" | "heat" | "sky" | "ring";
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(false);
  const ref = useDismiss(open, () => { setOpen(false); setList(false); });
  const picked = opts.with.filter((k) => k !== ix);
  const line = view === "line";
  const toggleIx = (k: FieldIndex) => {
    if (k === ix) return;
    const on = picked.includes(k);
    if (!on && picked.length >= MAX_COMPARE) return;
    set({ with: on ? picked.filter((x) => x !== k) : [...picked, k], compare: true });
  };
  return (
    <div className="ixo" ref={ref}>
      <button type="button" className={`ixo-btn${open ? " is-open" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label="Chart options" title="Chart options" onClick={() => setOpen((v) => !v)}>
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="ixo-menu" role="menu" aria-label="Chart options">
          <div className="ixo-h">Chart options</div>
          <Toggle on={opts.strip} label="Period strip" hint={line ? "Drag a window to zoom into part of the period" : "In the line view"} disabled={!line} onChange={(v) => set({ strip: v })} />
          <Toggle on={opts.compare} label="Compare indices" hint={line ? "More lines on the same chart" : "In the line view"} disabled={!line} onChange={(v) => set({ compare: v })} />
          {opts.compare && line && (
            <div className="ixo-pick">
              <button type="button" className="ixo-pick-btn" aria-haspopup="listbox" aria-expanded={list} onClick={() => setList((v) => !v)}>
                <span className="ixo-dots">
                  <i style={{ background: indexChipCss(ix) }} />
                  {picked.map((k, i) => <i key={k} style={{ background: compareColor(i) }} />)}
                </span>
                <span className="ixo-names">{[ix, ...picked].map((k) => INDEX_INFO[k].label).join(", ")}</span>
                <ChevronDown size={14} />
              </button>
              {list && (
                <div className="ixo-list" role="listbox" aria-multiselectable aria-label="Indices to compare">
                  {INDEX_GROUPS.filter((g) => g.indices.length).map((g) => (
                    <div key={g.id} className="ixo-group">
                      <div className="ixo-gh">{g.label}</div>
                      {g.indices.map((k) => {
                        const main = k === ix, on = main || picked.includes(k), n = picked.indexOf(k);
                        const off = !main && (!has(k) || (!on && picked.length >= MAX_COMPARE));
                        return (
                          <button key={k} type="button" role="option" aria-selected={on} aria-disabled={main || off || undefined}
                            className={`ixo-opt${main ? " is-main" : ""}`} disabled={off} onClick={() => toggleIx(k)}
                            title={main ? "The index on the map" : undefined}>
                            <span className={`ixo-cb${on ? " is-on" : ""}`} aria-hidden>{on && <Check size={11} strokeWidth={3} />}</span>
                            <i style={{ background: main ? indexChipCss(k) : n >= 0 ? compareColor(n) : indexChipCss(k) }} />
                            <b>{INDEX_INFO[k].label}</b><span>{INDEX_INFO[k].desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  <div className="ixo-foot">Any number of indices · each one is read from the same images, so every line covers the same dates</div>
                </div>
              )}
            </div>
          )}
          <Toggle on={opts.seasons} label="Earlier seasons" hint={line ? "The same weeks one to three years ago" : "In the line view"} disabled={!line} onChange={(v) => set({ seasons: v })} />
          <Toggle on={opts.shares} label="Field by class" hint={line ? "Share of the field in each legend class" : "In the line view"} disabled={!line} onChange={(v) => set({ shares: v })} />
          <Toggle on={opts.cv} label="Field uniformity" hint={line ? "How much the field differs inside (CV)" : "In the line view"} disabled={!line} onChange={(v) => set({ cv: v })} />
          <Toggle on={opts.band} label="Most of the field (10–90 %)" hint={line ? undefined : "In the line view"} disabled={!line} onChange={(v) => set({ band: v })} />
          <Toggle on={opts.est} label="Estimated days" hint="Between two clear dates, in the heatmap and 3D views" disabled={line} onChange={(v) => set({ est: v })} />
          <button type="button" className="ixo-reset" onClick={() => set({ ...OPTS0 })}><RotateCcw size={13} /> Reset</button>
        </div>
      )}
    </div>
  );
}

/** The period strip: the series in miniature with a window to drag (body moves it, edges resize it). */
export function PeriodStrip({ points, win, onChange, color }: {
  points: { f: number; v: number }[]; win: [number, number]; onChange: (w: [number, number]) => void; color: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "move" | "a" | "b"; x: number; w: [number, number] } | null>(null);
  const vs = points.map((p) => p.v), lo = Math.min(...vs), hi = Math.max(...vs, lo + 1e-6);
  const d = points.map((p, i) => `${i ? "L" : "M"}${(p.f * 100).toFixed(2)},${(26 - ((p.v - lo) / (hi - lo)) * 20).toFixed(2)}`).join(" ");
  const start = (mode: "move" | "a" | "b") => (e: React.PointerEvent) => {
    e.stopPropagation();
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    drag.current = { mode, x: e.clientX, w: win };
  };
  const move = (e: React.PointerEvent) => {
    const g = drag.current, el = box.current;
    if (!g || !el) return;
    const dx = (e.clientX - g.x) / el.getBoundingClientRect().width, min = 0.04;
    let [a, b] = g.w;
    if (g.mode === "move") { const w = b - a; a = Math.min(Math.max(0, a + dx), 1 - w); b = a + w; }
    else if (g.mode === "a") a = Math.min(Math.max(0, a + dx), b - min);
    else b = Math.max(Math.min(1, b + dx), a + min);
    onChange([a, b]);
  };
  const end = () => { drag.current = null; };
  return (
    <div className="ixo-strip" ref={box} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      role="slider" aria-label="Period window" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(win[0] * 100)} tabIndex={0}
      onKeyDown={(e) => { const s = e.shiftKey ? 0.1 : 0.02; const w = win[1] - win[0];
        if (e.key === "ArrowLeft") { e.preventDefault(); const a = Math.max(0, win[0] - s); onChange([a, a + w]); }
        if (e.key === "ArrowRight") { e.preventDefault(); const b = Math.min(1, win[1] + s); onChange([b - w, b]); } }}>
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden><path d={d} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" /></svg>
      <span className="ixo-shade" style={{ left: 0, width: `${win[0] * 100}%` }} />
      <span className="ixo-shade" style={{ left: `${win[1] * 100}%`, right: 0 }} />
      <span className="ixo-win" style={{ left: `${win[0] * 100}%`, width: `${(win[1] - win[0]) * 100}%` }} onPointerDown={start("move")}>
        <span className="ixo-hd is-a" onPointerDown={start("a")} />
        <span className="ixo-hd is-b" onPointerDown={start("b")} />
      </span>
    </div>
  );
}
