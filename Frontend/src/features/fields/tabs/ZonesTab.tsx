import { Layers, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Empty, Field, Progress, Select, Spinner, useToast } from "@/design-system/components";
import { zoneColor } from "@/gis/mapStyle";
import { api, imageUrl, type FieldT, type Job, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, ha, num } from "@/lib/format";
import { errorMessage, useApi, useJob } from "@/lib/hooks";
import { useWorkspace } from "../workspace";

export const ZONE_NAMES: Record<number, string[]> = { 2: ["Low", "High"], 3: ["Low", "Medium", "High"], 4: ["Very low", "Low", "High", "Very high"] };
export const zoneName = (cls: number, n: number) => ZONE_NAMES[n]?.[cls - 1] ?? `Zone ${cls}`;

export function ZonesTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers } = useWorkspace();
  const list = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`);
  const [selId, setSelId] = useState<string | null>(null);
  const sel = useApi<ZoneMapT>(selId ? `/zone-maps/${selId}` : null);
  const [view, setView] = useState<"zones" | "raster">("zones");
  const [cfg, setCfg] = useState({ n_zones: 3, method: "quantile", years: 4 });
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useJob(jobId, (j) => {
    setJobId(null);
    if (j.status === "succeeded") { toast(`Zones built from ${j.result.scenes} clear scenes`); list.reload(); setSelId(j.result.zone_map_id); }
    else toast(`Zone build failed: ${j.error} — credits refunded`, true);
  });

  useEffect(() => { if (!selId && list.data?.length) setSelId(list.data[0].id); }, [list.data, selId]);

  useEffect(() => {
    const zm = sel.data;
    if (!zm?.geojson) return;
    let url: string | null = null;
    let stop = false;
    if (view === "zones") {
      setLayers({ zones: { fc: zm.geojson, n: zm.n_zones }, overlay: null, legend: { title: "Productivity zones", items: zm.zones.map((z) => ({ color: zoneColor(z.zone_class, zm.n_zones), label: `${zoneName(z.zone_class, zm.n_zones)} · ${ha(z.area_ha)}` })) } });
    } else if (zm.image_url && zm.corners) {
      imageUrl(zm.image_url).then((u) => {
        if (stop) return URL.revokeObjectURL(u);
        url = u;
        setLayers({ zones: null, overlay: { url: u, corners: zm.corners! }, legend: { title: "Relative productivity", ramp: "linear-gradient(90deg,#B42318,#F04438,#FDB022,#FEE08B,#A6D96A,#32D583,#039855,#05603A)", labels: ["Low", "High"] } });
      });
    }
    return () => { stop = true; if (url) URL.revokeObjectURL(url); setLayers({ zones: null, overlay: null, legend: null }); };
  }, [sel.data, view, setLayers]);

  const build = async () => {
    try { setJobId((await api<Job>(`/fields/${field.id}/zone-maps`, { body: { ...cfg, name: `Productivity · ${cfg.n_zones} zones`, per_year: 2, max_cloud: 10 } })).id); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const remove = async (id: string) => {
    if (!confirm("Delete this zone map and prescriptions based on it?")) return;
    await api(`/zone-maps/${id}`, { method: "DELETE" }).catch((e) => toast(errorMessage(e), true));
    setSelId(null); list.reload();
  };

  return (
    <>
      {can("analysis:run") && (
        <div className="card-flat col gap-3">
          <h3>Build productivity zones</h3>
          <p className="subtle">Uses peak-season Sentinel-2 NDVI from several years, normalised per scene so stable high/low areas emerge regardless of crop or weather. 5 credits.</p>
          <div className="grid grid-3">
            <Field label="Zones"><Select value={String(cfg.n_zones)} onChange={(e) => setCfg({ ...cfg, n_zones: Number(e.target.value) })} options={[2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} zones` }))} /></Field>
            <Field label="Classes"><Select value={cfg.method} onChange={(e) => setCfg({ ...cfg, method: e.target.value })} options={[{ value: "quantile", label: "Equal area" }, { value: "kmeans", label: "Natural (k-means)" }]} /></Field>
            <Field label="History"><Select value={String(cfg.years)} onChange={(e) => setCfg({ ...cfg, years: Number(e.target.value) })} options={[2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} years` }))} /></Field>
          </div>
          <Button variant="primary" icon={<Layers size={15} />} loading={!!jobId} onClick={build}>Build zones</Button>
          {job && job.status !== "succeeded" && <><Progress value={job.status === "running" ? 0.5 : 0.1} /><span className="subtle">{job.status}… reading imagery for several seasons can take a minute.</span></>}
        </div>
      )}
      {list.loading && <Spinner />}
      {list.data && !list.data.length && !jobId && <Empty icon={<Layers size={28} />} title="No zone maps" text="Productivity zones are the basis for variable-rate prescriptions and targeted soil sampling." />}
      {!!list.data?.length && (
        <div className="row between">
          <Select value={selId ?? ""} onChange={(e) => setSelId(e.target.value)} options={list.data.map((z) => ({ value: z.id, label: `${z.name} · ${date(z.created_at)}` }))} />
          <div className="seg" style={{ flex: "none" }}>
            <button aria-pressed={view === "zones"} onClick={() => setView("zones")}>Zones</button>
            <button aria-pressed={view === "raster"} onClick={() => setView("raster")}>Raster</button>
          </div>
        </div>
      )}
      {sel.data && (
        <>
          <div>
            {sel.data.zones.map((z) => (
              <div key={z.zone_class} className="zone-row">
                <span className="zone-swatch" style={{ background: zoneColor(z.zone_class, sel.data!.n_zones) }} />
                <span><b>{zoneName(z.zone_class, sel.data!.n_zones)}</b></span>
                <span className="num">{ha(z.area_ha)}</span>
                <span className="num subtle">index {num(z.mean_value)}</span>
              </div>
            ))}
          </div>
          <div className="row wrap">{sel.data.scenes.map((s) => <Badge key={s.id}>{date(s.date)}</Badge>)}</div>
          {sel.data.scenes.length < 3 && <Alert tone="warning">Built from fewer than 3 clear scenes — zones may reflect a single season rather than stable productivity.</Alert>}
          {can("prescriptions:write") && <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => remove(sel.data!.id)}>Delete zone map</Button>}
        </>
      )}
    </>
  );
}
