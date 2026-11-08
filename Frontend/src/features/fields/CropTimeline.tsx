import { ChevronRight, Leaf, Repeat2 } from "lucide-react";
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
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = document.dir === "rtl" ? -el.scrollWidth : el.scrollWidth; }, [items.length]);
  if (!seasons.data || !items.length) return null;
  const risks = Object.values(notes).flat().filter((n) => n.level === "risk").length;
  return (
    <section className="ct" aria-label="Crop history">
      <div className="ct-head">
        <h3><Repeat2 size={15} /> Crop history</h3>
        {risks > 0 && <span className="ct-risk">{`${risks} rotation risk${risks > 1 ? "s" : ""}`}</span>}
        <button type="button" className="ct-open" onClick={onOpen}>Crop rotation <ChevronRight size={14} /></button>
      </div>
      <div className="ct-track" ref={scroller}>
        {items.map(({ s, c, cur }) => {
          const n = notes[s.id] ?? [];
          const lvl = n.some((x) => x.level === "risk") ? "risk" : n.some((x) => x.level === "caution") ? "caution" : n.length ? "good" : null;
          const crops = c ? [c.crop, ...(c.extra ?? []).map((e) => e.crop)] : [];
          return (
            <button key={s.id} type="button" className={`ct-item ${cur ? "is-current" : ""} ${s.start_date > today ? "is-future" : ""}`} onClick={onOpen}
              title={[`${s.name}: ${crops.join(" → ") || "no crop"}`, ...n.map((x) => x.message)].join("\n")}>
              <small className="ct-season">{s.name.replace(/^Season\s+/i, "")}</small>
              <span className="ct-bars">
                {crops.length ? crops.map((x, i) => <span key={i} className="ct-bar" style={{ background: `color-mix(in srgb, ${cropColor(x)} 22%, var(--surface))`, borderInlineStartColor: cropColor(x) }}><span className="truncate">{x}</span></span>)
                  : <span className="ct-bar ct-bar--empty"><span>{s.start_date > today ? "Plan" : cur ? "Add crop" : "—"}</span></span>}
              </span>
              {lvl && <span className={`cr-flag cr-flag--${lvl}`}>{lvl === "good" ? <Leaf size={10} /> : "!"}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
