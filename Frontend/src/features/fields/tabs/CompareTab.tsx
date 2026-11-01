import { Columns2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Empty, Field, Select, Spinner } from "@/design-system/components";
import { MapSwipe } from "@/gis/MapSwipe";
import { imageUrl, releaseImageUrl, type Corners, type FieldT, type Observation } from "@/lib/api";
import { date, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";

type Side = { url: string; corners: Corners; label: string } | null;

function useSide(o: Observation | undefined): Side {
  const [side, setSide] = useState<Side>(null);
  useEffect(() => {
    let held = false;
    let stop = false;
    setSide(null);
    const path = o?.image_url;
    if (path && o?.corners) imageUrl(path).then((x) => {
      if (stop) { releaseImageUrl(path); return; }
      held = true;
      setSide({ url: x, corners: o.corners!, label: `${o.index.toUpperCase()} · ${date(o.date)} · ${num(o.mean)}` });
    });
    return () => { stop = true; if (held && path) releaseImageUrl(path); };
  }, [o?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return side;
}

export function CompareTab({ field }: { field: FieldT }) {
  const ndvi = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndvi`);
  const ndmi = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndmi`);
  const ndwi = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndwi`);
  const savi = useApi<Observation[]>(`/fields/${field.id}/observations?index=savi`);
  const ndre = useApi<Observation[]>(`/fields/${field.id}/observations?index=ndre`);
  const all = useMemo(
    () => [...(ndvi.data ?? []), ...(ndmi.data ?? []), ...(ndwi.data ?? []), ...(savi.data ?? []), ...(ndre.data ?? [])]
      .filter((o) => o.image_url).sort((a, b) => b.date.localeCompare(a.date)),
    [ndvi.data, ndmi.data, ndwi.data, savi.data, ndre.data],
  );
  const [a, setA] = useState<string>("");
  const [b, setB] = useState<string>("");
  useEffect(() => { if (all.length >= 2 && !a) { setA(all[1].id); setB(all[0].id); } }, [all, a]);
  const left = useSide(all.find((o) => o.id === a));
  const right = useSide(all.find((o) => o.id === b));
  const opts = all.map((o) => ({ value: o.id, label: `${o.index.toUpperCase()} · ${date(o.date)} · mean ${num(o.mean)}` }));

  if (ndvi.loading) return <Spinner />;
  if (all.length < 2) return <Empty icon={<Columns2 size={28} />} title="Need two analyses" text="Compute at least two index maps (Status or Time series) to compare dates or indices side by side." />;
  return (
    <>
      <div className="grid grid-2">
        <Field label="Left"><Select value={a} onChange={(e) => setA(e.target.value)} options={opts} /></Field>
        <Field label="Right"><Select value={b} onChange={(e) => setB(e.target.value)} options={opts} /></Field>
      </div>
      <div style={{ height: 420 }}><MapSwipe left={left} right={right} bbox={field.bbox} outline={field.geometry} /></div>
      <p className="subtle">Drag the divider (or use ← →) to reveal changes between dates — e.g. before/after a hail event, or NDVI vs. NDMI on the same day.</p>
    </>
  );
}
