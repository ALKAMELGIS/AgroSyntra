import { ValueRamp } from "./ValueRamp";
import { ChevronRight, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Alert, Button } from "@/design-system/components";
import type { Farm, FieldGroup, FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { cropColor, currentCrop } from "./crops";
import { FieldThumb } from "./FieldExplorer";
import { IRRIGATION, STATUS_LABEL } from "./FieldModals";
import { FieldRotationPage } from "./FieldRotation";
import { RotPage } from "./RotPage";
import "./rotation.css";

/**
 * Field management: the drawn fields every other part of the system works on.
 *   /manage        all fields — name, area, farm, group, current crop, irrigation, soil, status
 *   /manage/:id    one field — name, picture, boundary editing, details, crops through the seasons
 */
export default function ManagePage() {
  const fields = useApi<FieldT[]>("/fields", []);
  return (
    <div className="rot-page">
      <Routes>
        <Route index element={<FieldList fields={fields} />} />
        <Route path=":fieldId" element={<FieldSettings fields={fields.data} loading={!fields.data} reload={() => void fields.reload()} />} />
      </Routes>
    </div>
  );
}

type Sort = "name" | "area" | "farm" | "crop";

function FieldList({ fields }: { fields: { data?: FieldT[]; error: unknown } }) {
  const nav = useNavigate();
  const { can } = useAuth();
  const farms = useApi<Farm[]>("/farms", []);
  const groups = useApi<FieldGroup[]>("/field-groups", []);
  const [q, setQ] = useState("");
  const [farm, setFarm] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const farmName = useMemo(() => new Map((farms.data ?? []).map((f) => [f.id, f.name])), [farms.data]);
  const groupName = useMemo(() => new Map((groups.data ?? []).map((g) => [g.id, g.name])), [groups.data]);
  const irr = useMemo(() => new Map(IRRIGATION.map((o) => [o.value, o.label])), []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (fields.data ?? []).filter((f) => (!farm || f.farm_id === farm) && (!s || f.name.toLowerCase().includes(s) || (currentCrop(f)?.crop ?? "").toLowerCase().includes(s)));
    const key = (f: FieldT): string | number => sort === "area" ? -f.area_ha : sort === "farm" ? farmName.get(f.farm_id ?? "") ?? "￿" : sort === "crop" ? currentCrop(f)?.crop ?? "￿" : f.name;
    return list.sort((a, b) => { const x = key(a), y = key(b); return (typeof x === "number" ? x - (y as number) : String(x).localeCompare(String(y), undefined, { numeric: true })) || a.name.localeCompare(b.name, undefined, { numeric: true }); });
  }, [fields.data, q, farm, sort, farmName]);
  const total = rows.reduce((t, f) => t + f.area_ha, 0);
  const open = (f: FieldT) => nav(`/manage/${f.id}`, { state: { back: "/manage" } });
  return (
    <div className="fm">
      <div className="fm-col">
        <div className="fm-head">
          <h1 className="fm-title">Field list</h1>
          {can("fields:write") && <Button variant="primary" icon={<Plus size={15} />} onClick={() => nav("/fields")}>Add fields</Button>}
        </div>
        <p className="subtle">Every field on the farm. Analyses, prescriptions, crop plans and reports all start from here.</p>
        <div className="fm-tools">
          <label className="fm-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search fields or crops" aria-label="Search fields or crops" /></label>
          <select className="select fm-farm" value={farm} onChange={(e) => setFarm(e.target.value)} aria-label="Farm">
            <option value="">All farms</option>
            {(farms.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select className="select fm-farm" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
            <option value="name">Sort by name</option><option value="area">Sort by area</option><option value="farm">Sort by farm</option><option value="crop">Sort by crop</option>
          </select>
          <span className="subtle num fm-count">{`${rows.length} field${rows.length === 1 ? "" : "s"} · ${num(total, 1)} ha`}</span>
        </div>
        {fields.error ? <Alert tone="error">{errorMessage(fields.error as Error)}</Alert> : !fields.data ? <div className="cr-loading" style={{ minHeight: 240, margin: 0 }} /> : !rows.length ? (
          <div className="fp-empty"><h3>{fields.data.length ? "No field matches" : "No fields yet"}</h3><p>{fields.data.length ? "Try another search or farm." : "Draw or import your fields on the map; everything else builds on them."}</p></div>
        ) : (
          <div className="fm-table" role="table" aria-label="Fields">
            <div className="fm-tr fm-th" role="row">
              <span role="columnheader">Field</span><span role="columnheader" className="num">Area</span><span role="columnheader">Farm</span><span role="columnheader">Current crop</span>
              <span role="columnheader">Irrigation</span><span role="columnheader">Soil</span><span role="columnheader">Status</span><span aria-hidden /><span role="columnheader" className="num">NDVI</span>
            </div>
            {rows.map((f) => {
              const c = currentCrop(f);
              return (
                <button key={f.id} type="button" className="fm-tr" role="row" onClick={() => open(f)} aria-label={`Open ${f.name}`}>
                  <span className="fm-name" role="cell"><FieldThumb field={f} size={38} /><span className="col" style={{ gap: 0, minWidth: 0 }}><b className="truncate">{f.name}</b>
                    {f.group_id && <small className="subtle truncate">{groupName.get(f.group_id)}</small>}</span></span>
                  <span role="cell" className="num">{num(f.area_ha, 1)} ha</span>
                  <span role="cell" className="truncate">{farmName.get(f.farm_id ?? "") ?? "—"}</span>
                  <span role="cell" className="fm-crop">{c ? <><i style={{ background: cropColor(c.crop) }} /><span className="truncate">{c.crop}</span></> : <span className="subtle">—</span>}</span>
                  <span role="cell" className="truncate">{f.irrigation ? irr.get(f.irrigation) ?? f.irrigation : "—"}</span>
                  <span role="cell" className="truncate">{f.soil_type || "—"}</span>
                  <span role="cell"><span className={`fm-status fm-status--${f.status}`}>{STATUS_LABEL[f.status]}</span></span>
                  <ChevronRight size={16} className="fm-go" aria-hidden />
                  <span role="cell" className="fm-ndvi">{f.latest_ndvi != null ? <><b className="num">{f.latest_ndvi.toFixed(2)}</b><ValueRamp ix="ndvi" v={f.latest_ndvi} /></> : <span className="subtle">—</span>}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function FieldSettings({ fields, loading, reload }: { fields?: FieldT[]; loading: boolean; reload: () => void }) {
  const nav = useNavigate();
  const loc = useLocation();
  const { fieldId } = useParams();
  const [q] = useSearchParams();
  const back = (loc.state as { back?: string } | null)?.back ?? "/manage";
  const backLabel = back.startsWith("/rotation") ? "Crop rotation" : back.startsWith("/fields") ? "Fields" : "Field";
  const goBack = () => nav(back);
  const f = fields?.find((x) => x.id === fieldId);
  if (!f) {
    return <RotPage title={loading ? "…" : "Field not found"} backLabel={backLabel} onClose={goBack}>
      {loading ? <div className="cr-loading" style={{ minHeight: 240, margin: 0 }} /> : <p className="subtle">This field was removed or belongs to another organization.</p>}
    </RotPage>;
  }
  return (
    <FieldRotationPage key={f.id} field={f} focusSeason={q.get("season")} backLabel={backLabel} onClose={goBack}
      onSaved={reload}
      onNewSeason={() => nav("/rotation/season/new", { state: { back: `/manage/${f.id}` } })}
      onEditBoundary={() => nav(`/fields/${f.id}?edit=boundary`)} />
  );
}
