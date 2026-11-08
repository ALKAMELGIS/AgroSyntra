import { useMemo } from "react";
import { Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Alert } from "@/design-system/components";
import type { FieldT } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { AllocateDialog, CropRotation, SeasonDialog, type RotCrop, type RotData, type RotSeason } from "./CropRotation";
import { FieldRotationPage } from "./FieldRotation";
import { RotationInsights } from "./RotationInsights";
import { RotPage } from "./RotPage";
import "./rotation.css";

/**
 * Crop rotation as its own full page (no map behind, no pop-up windows):
 *   /rotation                     fields × seasons
 *   /rotation/field/:id?season=   one field, every season (field editing)
 *   /rotation/allocate/:seasonId  automatic crop allocation
 *   /rotation/season/new | /:id   create / edit a season
 *   /rotation/insights            yield through the rotation
 */
export default function RotationPage() {
  const nav = useNavigate();
  const loc = useLocation();
  const fields = useApi<FieldT[]>("/fields", []);
  const rot = useApi<RotData>("/rotation", []);
  const reload = () => { void rot.reload(); void fields.reload(); };
  const home = () => nav("/rotation");
  const list = fields.data ?? [];
  const seasons = useMemo(() => [...(rot.data?.seasons ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date)), [rot.data]);
  const cellMap = useMemo(() => new Map((rot.data?.cells ?? []).map((c) => [`${c.field_id}:${c.season_id}`, c.crops])), [rot.data]);
  const cropsOf = (f: FieldT, s: RotSeason): RotCrop[] => cellMap.get(`${f.id}:${s.id}`) ?? [];
  const outOf = (f: FieldT, s: RotSeason) => s.excluded_fields.includes(f.id);
  const back = (loc.state as { back?: string } | null)?.back;

  if (fields.error) return <div className="rpg"><div className="rpg-col"><Alert tone="error">{errorMessage(fields.error)}</Alert></div></div>;
  return (
    <div className="rot-page">
      <Routes>
        <Route index element={
          <CropRotation fields={list} rot={rot} onChanged={reload}
            onOpenField={(id, sid) => nav(`/rotation/field/${id}${sid ? `?season=${sid}` : ""}`)}
            onAllocate={(sid) => nav(`/rotation/allocate/${sid}`)}
            onSeason={(id) => nav(`/rotation/season/${id}`)}
            onInsights={() => nav("/rotation/insights")}
            onAddField={() => nav("/fields")} />
        } />
        <Route path="field/:fieldId" element={<FieldView fields={list} loading={!fields.data} onDone={() => { reload(); home(); }} onBack={home}
          onNewSeason={(fid) => nav("/rotation/season/new", { state: { back: `/rotation/field/${fid}` } })} />} />
        <Route path="allocate/:seasonId" element={<AllocateView seasons={seasons} loading={!rot.data || !fields.data} fields={list} cropsOf={cropsOf} outOf={outOf}
          onBack={home} onApplied={() => { reload(); home(); }} />} />
        <Route path="season/:seasonId" element={<SeasonView seasons={seasons} loading={!rot.data}
          onBack={() => nav(back ?? "/rotation")} onSaved={() => { void rot.reload(); nav(back ?? "/rotation"); }} />} />
        <Route path="insights" element={<RotationInsights onClose={home} />} />
        <Route path="*" element={<RotPage title="Not found" onClose={home}><p className="subtle">This part of crop rotation does not exist.</p></RotPage>} />
      </Routes>
    </div>
  );
}

function Loading({ onBack }: { onBack: () => void }) {
  return <RotPage title="…" onClose={onBack}><div className="cr-loading" style={{ minHeight: 240, margin: 0 }} /></RotPage>;
}

function FieldView({ fields, loading, onDone, onBack, onNewSeason }: { fields: FieldT[]; loading: boolean; onDone: () => void; onBack: () => void; onNewSeason: (fieldId: string) => void }) {
  const { fieldId } = useParams();
  const [q] = useSearchParams();
  const f = fields.find((x) => x.id === fieldId);
  if (!f) return loading ? <Loading onBack={onBack} /> : <RotPage title="Field not found" onClose={onBack}><p className="subtle">This field was removed or belongs to another organization.</p></RotPage>;
  return <FieldRotationPage key={f.id} field={f} focusSeason={q.get("season")} onClose={onBack} onSaved={onDone} onNewSeason={() => onNewSeason(f.id)} />;
}

function AllocateView({ seasons, loading, fields, cropsOf, outOf, onBack, onApplied }: {
  seasons: RotSeason[]; loading: boolean; fields: FieldT[]; cropsOf: (f: FieldT, s: RotSeason) => RotCrop[]; outOf: (f: FieldT, s: RotSeason) => boolean;
  onBack: () => void; onApplied: () => void;
}) {
  const { seasonId } = useParams();
  const s = seasons.find((x) => x.id === seasonId);
  if (!s) return loading ? <Loading onBack={onBack} /> : <RotPage title="Season not found" onClose={onBack}><p className="subtle">This season was deleted.</p></RotPage>;
  return <AllocateDialog key={s.id} season={s} seasons={seasons} fields={fields.filter((f) => !outOf(f, s))} cropsOf={cropsOf} outOf={outOf} onClose={onBack} onApplied={onApplied} />;
}

function SeasonView({ seasons, loading, onBack, onSaved }: { seasons: RotSeason[]; loading: boolean; onBack: () => void; onSaved: () => void }) {
  const { seasonId } = useParams();
  if (seasonId === "new") return loading ? <Loading onBack={onBack} /> : <SeasonDialog season={null} seasons={seasons} onClose={onBack} onSaved={onSaved} />;
  const s = seasons.find((x) => x.id === seasonId);
  if (!s) return loading ? <Loading onBack={onBack} /> : <RotPage title="Season not found" onClose={onBack}><p className="subtle">This season was deleted.</p></RotPage>;
  return <SeasonDialog key={s.id} season={s} seasons={seasons} onClose={onBack} onSaved={onSaved} />;
}
