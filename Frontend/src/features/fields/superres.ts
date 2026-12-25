import { api } from "@/lib/api";

export type Corners4 = [[number, number], [number, number], [number, number], [number, number]];
export type SuperRes = { image_url: string; contrast_url: string | null; corners: Corners4; stats: { mean: number | null }; resolution_m: number; model: string };
const srCache = new Map<string, Promise<SuperRes>>();
/** One field · date · index at 5 m; asked once per session (the server also keeps it, so a later visit is free). */
export function superResOf(fieldId: string, sceneId: string, index: string, resolution: number = 2.5): Promise<SuperRes> {
  const k = `${fieldId}:${sceneId}:${index}:${resolution}`;
  let p = srCache.get(k);
  if (!p) {
    p = api<SuperRes>(`/fields/${fieldId}/superres`, { body: { scene_id: sceneId, index, resolution } });
    srCache.set(k, p);
    p.catch(() => srCache.delete(k));
  }
  return p;
}


/** The boundary changed: forget the field's enhanced pictures (they were cut to the old shape). */
export function forgetSuperRes(fieldId: string) {
  for (const k of [...srCache.keys()]) if (k.startsWith(`${fieldId}:`)) srCache.delete(k);
}
