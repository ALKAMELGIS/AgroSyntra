import { useMemo } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Alert } from "@/design-system/components";
import type { FieldT } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { AllocateDialog, CropRotation, SeasonDialog, type RotCrop, type RotData, type RotSeason } from "./CropRotation";
import { RotationInsights } from "./RotationInsights";
import { RotPage } from "./RotPage";
import { PlanningTabs } from "../planning/PlanningPage";
import "./rotation.css";

/**
 * Crop rotation as its own full page (no map behind, no pop-up windows):
 *   /rotation                     fields × seasons
 *   (a field's own page is in Field management: /manage/:id)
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
        <Route index element={<>
          <PlanningTabs />
          <CropRotation fields={list} rot={rot} onChanged={reload}
            onOpenField={(id, sid) => nav(`/manage/${id}${sid ? `?season=${sid}` : ""}`, { state: { back: "/rotation" } })}
            onAllocate={(sid) => nav(`/rotation/allocate/${sid}`)}
            onSeason={(id) => nav(`/rotation/season/${id}`)}
            onInsights={() => nav("/rotation/insights")}
            onAddField={() => nav("/fields")} />
        </>} />
        <Route path="field/:fieldId" element={<LegacyField />} />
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

/** old address of the field page: it lives in Field management now */
function LegacyField() {
  const { fieldId } = useParams();
  const [q] = useSearchParams();
  return <Navigate to={`/manage/${fieldId}${q.get("season") ? `?season=${q.get("season")}` : ""}`} replace state={{ back: "/rotation" }} />;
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
