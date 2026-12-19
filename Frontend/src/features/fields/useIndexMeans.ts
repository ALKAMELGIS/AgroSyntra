import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/** The field's mean in every index for one image (server: /fields/{id}/index-means/{scene}), for the layer list.
 *  Kept for the visit: the same field and image never ask twice. No credits are spent. */
type Means = Record<string, number>;
const cache = new Map<string, Promise<Means>>();

export function useIndexMeans(fieldId: string | null | undefined, sceneId: string | null | undefined, enabled = true): Means | null {
  const key = fieldId && sceneId && !sceneId.startsWith("live:") ? `${fieldId}:${sceneId}` : null;
  const [means, setMeans] = useState<Means | null>(null);
  useEffect(() => {
    if (!key || !enabled) return;
    let on = true;
    if (!cache.has(key)) {
      const p = api<{ means: Means }>(`/fields/${fieldId}/index-means/${encodeURIComponent(sceneId!)}`).then((r) => r.means);
      p.catch(() => cache.delete(key)); // a failed read is asked again next time
      cache.set(key, p);
    }
    cache.get(key)!.then((m) => { if (on) setMeans(m); }).catch(() => { if (on) setMeans(null); });
    return () => { on = false; };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return key ? means : null;
}

/** A reading as the list shows it: two decimals for 0–1 indices, fewer for wide ones (RECI 0–6, FVC %). */
export function fmtReading(v: number): string {
  const a = Math.abs(v);
  return a >= 10 ? v.toFixed(0) : a >= 2 ? v.toFixed(1) : v.toFixed(2);
}
