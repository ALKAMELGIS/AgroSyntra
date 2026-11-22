import { ChevronRight, Repeat2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type FieldT, type Season } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { RotNote } from "./CropRotation";
import { cropColor } from "./crops";
import "./rotation.css";

/**
 * A field's crops through the seasons (oldest → newest), with rotation warnings. Shown on the field page;
 * a click opens the field's crop rotation for editing.
 */
export function CropTimeline({ field, onOpen }: { field: FieldT; onOpen: () => void }) {
  const seasons = useApi<Season[]>("/seasons", []);
  const key = field.crops.map((c) => `${c.season_id}:${c.crop}:${(c.extra ?? []).map((e) => e.crop).join("+")}`).join("|");
  const [notes, setNotes] = useState<Record<string, RotNote[]>>({});
  useEffect(() => {
    let live = true;
    void api<{ notes: Record<string, RotNote[]> }>("/rotation/check", { body: { field_id: field.id, seasons: {} } }).then((r) => live && setNotes(r.notes)).catch(() => undefined);
    return () => { live = false; };
  }, [field.id, key]);
  const scroller = useRef<HTMLDivElement>(null);
  const today = new Date().toISOString().slice(0, 10);
  const items = useMemo(() => {
    const by = new Map(field.crops.map((c) => [c.season_id, c]));
    return [...(seasons.data ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date))
      .map((s) => ({ s, c: by.get(s.id), cur: s.start_date <= today && s.end_date >= today }))
      .filter((x) => x.c || x.cur || x.s.start_date > today);
  }, [seasons.data, field.crops, today]);
  // open on the newest seasons; again once the panel is laid out (a closed phone sheet has no width yet)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const toEnd = () => { el.scrollLeft = getComputedStyle(el).direction === "rtl" ? -el.scrollWidth : el.scrollWidth; };
    toEnd();
    let done = el.clientWidth > 0;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { if (!done && el.clientWidth > 0) { done = true; toEnd(); } }) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [items.length]);
  if (!seasons.data || !items.length) return null;
  const risks = Object.values(notes).flat().filter((n) => n.level === "risk").length;
  return (
    <section className="ct" aria-label="Crop history">
      <div className="ct-head">
        <h3><Repeat2 size={15} /> Crop history</h3>
        {risks > 0 && <span className="ct-risk">{`${risks} rotation risk${risks > 1 ? "s" : ""}`}</span>}
        <button type="button" className="ct-open" onClick={onOpen}>Crop rotation <ChevronRight size={14} /></button>
      </div>
      {/* one bar: a segment per season (oldest → newest), its crops side by side, empty or planned seasons dashed,
          today marked inside the current season; the season names run under the bar */}
      <div className="ct-track ct-tl" ref={scroller}>
        {items.map(({ s, c, cur }) => {
          const n = notes[s.id] ?? [];
          const lvl = n.some((x) => x.level === "risk") ? "risk" : n.some((x) => x.level === "caution") ? "caution" : n.length ? "good" : null;
          const crops = c ? [c.crop, ...(c.extra ?? []).map((e) => e.crop)] : [];
          const t0 = Date.parse(s.start_date), t1 = Date.parse(s.end_date);
          const at = cur && t1 > t0 ? Math.min(100, Math.max(0, ((Date.parse(today) - t0) / (t1 - t0)) * 100)) : null;
          return (
            <button key={s.id} type="button" className={`ct-item ${cur ? "is-current" : ""} ${s.start_date > today ? "is-future" : ""}`} onClick={onOpen}
              title={[`${s.name}: ${crops.join(" → ") || "no crop"}`, ...n.map((x) => x.message)].join("\n")}>
              <span className="ct-bars">
                {crops.length ? crops.map((x, i) => <span key={i} className="ct-bar" style={{ background: `color-mix(in srgb, ${cropColor(x)} 38%, var(--surface))` }}><span className="truncate">{x}</span></span>)
                  : <span className="ct-bar ct-bar--empty"><span className="truncate">{s.start_date > today ? "+ Plan" : cur ? "+ Add crop" : "—"}</span></span>}
                {at != null && <i className="ct-today" style={{ insetInlineStart: `${at}%` }} aria-hidden />}
              </span>
              <small className="ct-season">{s.name.replace(/^Season\s+/i, "")}{lvl && <span className={`ct-dot ct-dot--${lvl}`} aria-label={lvl} />}</small>
            </button>
          );
        })}
      </div>
    </section>
  );
}
