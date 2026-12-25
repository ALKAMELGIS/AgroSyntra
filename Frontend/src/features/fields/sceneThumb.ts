import { API_BASE, authHeaders } from "@/lib/api";

/** A report date's picture: the field's index on that acquisition (clipped, contrast-stretched) and where it lies,
 *  shared by the gallery card and the map viewer. */
export type Thumb = { url: string; corners: number[][] | null };
const thumbs = new Map<string, Promise<Thumb>>();
export function loadThumb(fieldId: string, sceneId: string, index: string, mode: "relative" | "absolute" = "relative"): Promise<Thumb> {
  const path = `/fields/${fieldId}/scene-thumb/${encodeURIComponent(sceneId)}/${index}.png?v=3${mode === "absolute" ? "&mode=absolute" : ""}`; // v: earlier responses lacked corners
  let p = thumbs.get(path);
  if (!p) {
    p = fetch(`${API_BASE}/api/v1${path}`, { headers: authHeaders() }).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      let corners: number[][] | null = null;
      try { corners = JSON.parse(r.headers.get("X-Corners") ?? "null"); } catch { corners = null; }
      return { url: URL.createObjectURL(await r.blob()), corners };
    });
    p.catch(() => thumbs.delete(path)); // asked again next time
    thumbs.set(path, p);
  }
  return p;
}
