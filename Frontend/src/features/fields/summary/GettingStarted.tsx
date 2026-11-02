import { Check, PenLine, Satellite, Sparkles, Sprout, Upload, X } from "lucide-react";
import { useState } from "react";
import { openAssistant } from "@/features/assistant/Assistant";
import type { FieldT } from "@/lib/api";
import "./verdict.css";

const KEY = "ags.gs.dismissed";

/** First steps for a new account, ticked off from the account's own data; disappears once the basics are done. */
export function GettingStarted({ fields, canWrite, onDraw, onImport, onOpenField }:
  { fields: FieldT[]; canWrite: boolean; onDraw: () => void; onImport: () => void; onOpenField: (id: string) => void }) {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } });
  const first = fields[0];
  const steps = [
    { done: fields.length > 0, icon: PenLine, title: "Add your first field", text: "Draw its boundary on the map, or import GeoJSON / Shapefile." },
    { done: fields.some((f) => f.crops.length > 0), icon: Sprout, title: "Tell us what grows there", text: "The crop and sowing date tune water and vegetation advice." },
    { done: fields.some((f) => f.latest_ndvi != null), icon: Satellite, title: "Get the first satellite reading", text: "Sentinel-2 passes every 5 days; the first clear image shows the field's vegetation." },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (hidden || left === 0) return null;
  const next = steps.findIndex((s) => !s.done);
  const dismiss = () => { try { localStorage.setItem(KEY, "1"); } catch { /* storage blocked */ } setHidden(true); };
  return (
    <section className="gs" aria-label="Getting started">
      <div className="gs-head">
        <div><b>Getting started</b><span>{steps.length - left} of {steps.length} done</span></div>
        {fields.length > 0 && <button type="button" className="gs-x" onClick={dismiss} aria-label="Hide getting started" title="Hide"><X size={15} /></button>}
      </div>
      <div className="gs-bar" aria-hidden><i style={{ width: `${((steps.length - left) / steps.length) * 100}%` }} /></div>
      <ol className="gs-steps">
        {steps.map((s, i) => {
          const Icon = s.done ? Check : s.icon;
          return (
            <li key={s.title} className={s.done ? "done" : i === next ? "next" : ""}>
              <span className="gs-ico"><Icon size={14} aria-hidden /></span>
              <div>
                <b>{s.title}</b>
                {i === next && <span>{s.text}</span>}
                {i === next && canWrite && i === 0 && (
                  <div className="gs-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={onDraw}><PenLine size={14} aria-hidden /> Draw a field</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={onImport}><Upload size={14} aria-hidden /> Import</button>
                  </div>
                )}
                {i === next && i > 0 && first && (
                  <div className="gs-actions"><button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenField(first.id)}>Open <span data-no-i18n>{first.name}</span></button></div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className="gs-ai" onClick={() => openAssistant()}><Sparkles size={14} aria-hidden /> Questions? Ask the assistant</button>
    </section>
  );
}
