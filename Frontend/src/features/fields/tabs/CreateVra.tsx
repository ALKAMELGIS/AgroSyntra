import { Check, Circle, CircleDot, FlaskConical, Layers, Satellite, Shield, FlaskRound, Sprout, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Progress, useToast } from "@/design-system/components";
import { api, type FieldT, type Job, type ZoneMapT } from "@/lib/api";
import { date } from "@/lib/format";
import { errorMessage, useJob } from "@/lib/hooks";
import { useFieldIndexObservations } from "../useFieldIndexObservations";
import type { RxKind } from "./RxEditor";

type Source = "productivity" | "ndvi" | "soil";
const KIND_CARDS: { id: RxKind; label: string; icon: typeof Sprout }[] = [
  { id: "planting", label: "Planting", icon: Sprout },
  { id: "crop_protection", label: "Crop protection", icon: Shield },
  { id: "fertilizer", label: "Fertilizer application", icon: FlaskRound },
  { id: "multiple", label: "Multiple inputs", icon: Layers },
];

/**
 * OneSoil-style "Create VRA map": pick the operation, pick the source (productivity map, recent NDVI image or soil
 * analysis), then the editor opens on the right zone map — building the zones first when they don't exist yet.
 */
export function CreateVraModal({ field, zoneMaps, onClose, onReady }: {
  field: FieldT; zoneMaps: ZoneMapT[]; onClose: () => void; onReady: (kind: RxKind, zoneMapId: string) => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<RxKind>("planting");
  const prod = zoneMaps.find((z) => z.source === "productivity" && !z.stale);
  const soil = zoneMaps.find((z) => z.source === "sampling" && !z.stale);
  const obs = useFieldIndexObservations(field.id);
  const recent = useMemo(() => (obs.pick("ndvi").data ?? []).filter((o) => o.valid_fraction >= 0.6).sort((a, b) => a.date.localeCompare(b.date)).pop() ?? null, [obs]);
  const [source, setSource] = useState<Source>("productivity");
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const job = useJob(jobId, (j) => {
    setJobId(null); setBusy(false);
    const id = (j.result as { zone_map_id?: string } | null)?.zone_map_id;
    if (j.status === "succeeded" && id) onReady(kind, id);
    else toast(j.status === "cancelled" ? "Cancelled" : `Zones failed: ${j.error ?? "unknown error"}`, true);
  }, 1500);

  const sources: { id: Source; label: string; icon: typeof Sprout; hint: string; disabled?: boolean }[] = [
    { id: "productivity", label: "Productivity map", icon: Layers, hint: prod ? `${prod.n_zones} zones · ${date(prod.created_at)}` : "Built now from several seasons of Sentinel-2" },
    { id: "ndvi", label: "Recent NDVI image", icon: Satellite, hint: recent ? `${date(recent.date)} · ${Math.round(recent.valid_fraction * 100)}% clear` : "No clear NDVI image yet", disabled: !recent },
    { id: "soil", label: "Soil analysis results", icon: FlaskConical, hint: soil ? soil.name : "Run a soil sampling plan first", disabled: !soil },
  ];

  const create = async () => {
    try {
      if (source === "productivity" && prod) return onReady(kind, prod.id);
      if (source === "soil" && soil) return onReady(kind, soil.id);
      setBusy(true);
      const j = source === "ndvi" && recent
        ? await api<Job>(`/fields/${field.id}/vegetation-zones`, { body: { name: `NDVI zones · ${date(recent.date)}`, scene_id: recent.scene_id, index: "ndvi", n_zones: 3, method: "quantile" } })
        : await api<Job>(`/fields/${field.id}/zone-maps`, { body: { name: "Productivity zones", n_zones: 3, method: "quantile" } });
      setJobId(j.id);
    } catch (e) { setBusy(false); toast(errorMessage(e), true); }
  };

  return (
    <div className="fd-weather-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="cvra" role="dialog" aria-modal="true" aria-label="Create VRA map">
        <header className="cvra-head"><h3>Create VRA map</h3><button type="button" className="wx-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={19} /></button></header>
        <div className="cvra-body">
          <div className="cvra-kinds" role="radiogroup" aria-label="Operation">
            {KIND_CARDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className="cvra-kind" onClick={() => setKind(k.id)} disabled={busy}>
                {kind === k.id ? <CircleDot size={17} className="cvra-radio" /> : <Circle size={17} className="cvra-radio" />}
                <k.icon size={20} />
                <span>{k.label}</span>
              </button>
            ))}
          </div>
          <div className="cvra-side">
            <p className="cvra-label">Source for prescription map:</p>
            <ul className="cvra-sources" role="radiogroup" aria-label="Source">
              {sources.map((s) => (
                <li key={s.id}>
                  <button type="button" role="radio" aria-checked={source === s.id} disabled={s.disabled || busy} onClick={() => setSource(s.id)} title={s.hint}>
                    <s.icon size={15} /><span className="cvra-src-text"><b>{s.label}</b><small>{s.hint}</small></span>
                    {source === s.id && <Check size={15} className="cvra-check" />}
                  </button>
                </li>
              ))}
            </ul>
            {busy && (
              <div className="cvra-progress">
                <small>{source === "ndvi" ? "Building zones from the NDVI image…" : "Building the productivity map from past seasons…"}</small>
                <Progress value={job?.progress ?? 0.05} />
              </div>
            )}
            <button type="button" className="cvra-create" onClick={() => void create()} disabled={busy}>{busy ? "Preparing…" : "Create map"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
