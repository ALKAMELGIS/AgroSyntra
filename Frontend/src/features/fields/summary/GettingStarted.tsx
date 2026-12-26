import { PenLine, Satellite, MessagesSquare, Sprout, Upload, X } from "lucide-react";
import { useState } from "react";
import { openAssistant } from "@/features/assistant/events";
import type { FieldT } from "@/lib/api";
import "./verdict.css";

const KEY = "ags.gs.dismissed";

/** First steps for a new account, ticked off from the account's own data; disappears once the basics are done. */
export function GettingStarted({ fields, pick, canWrite, onDraw, onImport, onOpenField }:
  { fields: FieldT[]; /** the one ticked field: "Open" opens it */ pick?: FieldT; canWrite: boolean; onDraw: () => void; onImport: () => void; onOpenField: (id: string) => void }) {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } });
  const first = pick ?? fields[0];
  const steps = [
    { done: fields.length > 0, icon: PenLine, title: "Add your first field", text: "Draw its boundary on the map, or import GeoJSON / Shapefile." },
    { done: fields.some((f) => f.crops.length > 0), icon: Sprout, title: "Tell us what grows there", text: "The crop and sowing date tune water and vegetation advice." },
    { done: fields.some((f) => f.latest_ndvi != null), icon: Satellite, title: "Get the first satellite reading", text: "Sentinel-2 passes every 5 days; the first clear image shows the field's vegetation." },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (hidden || left === 0) return null;
  const next = steps.findIndex((s) => !s.done);
  const dismiss = () => { try { localStorage.setItem(KEY, "1"); } catch { /* storage blocked */ } setHidden(true); };
  const done = steps.length - left;
  const step = steps[next];
  const Icon = step.icon;
  const R = 13, C = 2 * Math.PI * R;
  return (
    <section className="gs" aria-label="Getting started">
      <button type="button" className="gs-ring" aria-label={`Step ${next + 1} of ${steps.length}: ${step.title}`} aria-describedby="gs-tip">
        <svg className="gs-ring-svg" viewBox="0 0 32 32" aria-hidden>
          <circle cx="16" cy="16" r={R} className="gs-ring-bg" />
          {done > 0 && <circle cx="16" cy="16" r={R} className="gs-ring-fg" strokeDasharray={`${(done / steps.length) * C} ${C}`} />}
        </svg>
        <Icon size={14} aria-hidden />
        <span id="gs-tip" role="tooltip" className="gs-tip">
          <small>Step {next + 1} of {steps.length}</small>
          <b>{step.title}</b>
          <span>{step.text}</span>
        </span>
      </button>
      <span className="gs-fill" aria-hidden />
      <div className="gs-act">
        {next === 0 && canWrite && (
          <>
            <button type="button" className="gs-go" onClick={onDraw}><PenLine size={13} aria-hidden /> Draw</button>
            <button type="button" className="gs-icon" onClick={onImport} aria-label="Import GeoJSON / Shapefile" title="Import GeoJSON / Shapefile"><Upload size={14} /></button>
          </>
        )}
        {next > 0 && first && (
          <button type="button" className="gs-go" onClick={() => onOpenField(first.id)} title={step.text}>Open <span data-no-i18n>{first.name}</span></button>
        )}
        <button type="button" className="gs-icon" onClick={() => openAssistant()} aria-label="Ask the assistant" title="Questions? Ask the assistant"><MessagesSquare size={14} /></button>
        {fields.length > 0 && <button type="button" className="gs-icon" onClick={dismiss} aria-label="Hide getting started" title="Hide"><X size={14} /></button>}
      </div>
    </section>
  );
}
