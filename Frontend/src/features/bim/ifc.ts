/**
 * IFC → elements, in the browser (web-ifc, WASM, loaded on first use). Each element keeps its triangles as mesh parts in
 * the model frame web-ifc gives: x = east, y = up, z = −north, metres, with the placement already applied. Edits bake
 * into these arrays; the original file is never rewritten.
 */
export type Part = { pos: Float32Array; nrm: Float32Array; idx: Uint32Array; color: [number, number, number, number] };
export type Attrs = Record<string, string | number | boolean | null>;
export type Element = { id: number; parts: Part[]; attrs: Attrs };
export type Georef = { lng: number; lat: number; alt: number; known: boolean };
export type BimModel = { name: string; elements: Map<number, Element>; georef: Georef; levels: string[] };

const dms = (v: unknown): number | null => {
  let raw: unknown = v;
  if (raw && typeof raw === "object" && !Array.isArray(raw) && "value" in (raw as object)) raw = (raw as { value: unknown }).value;
  if (raw == null || typeof raw !== "object") return null;
  const a = Array.from(raw as ArrayLike<unknown>).map((x) => Number((x as { value?: number })?.value ?? x));
  if (!a || a.length < 3 || a.some((x) => !Number.isFinite(x))) return null;
  const sign = a.some((x) => x < 0) ? -1 : 1;
  const [d, m, s, u = 0] = a.map(Math.abs);
  return sign * (d + m / 60 + (s + u / 1e6) / 3600);
};
const val = (x: unknown): string | number | boolean | null => {
  if (x == null) return null;
  if (typeof x === "object" && "value" in (x as object)) return val((x as { value: unknown }).value);
  return typeof x === "string" || typeof x === "number" || typeof x === "boolean" ? x : null;
};

/** Parse an IFC file. `fallback` places a model whose site has no latitude / longitude (the map's centre). */
export async function loadIfc(bytes: Uint8Array, name: string, fallback: { lng: number; lat: number }): Promise<BimModel> {
  const W = await import("web-ifc");
  const api = new W.IfcAPI();
  api.SetWasmPath(`${import.meta.env.BASE_URL}wasm/`, true);
  await api.Init();
  const mid = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  try {
    const elements = new Map<number, Element>();
    api.StreamAllMeshes(mid, (mesh) => {
      const parts: Part[] = [];
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const pg = mesh.geometries.get(i);
        const g = api.GetGeometry(mid, pg.geometryExpressID);
        const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
        const ix = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
        const m = pg.flatTransformation;
        const n = v.length / 6, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
        for (let k = 0; k < n; k++) {
          const x = v[k * 6], y = v[k * 6 + 1], z = v[k * 6 + 2], a = v[k * 6 + 3], b = v[k * 6 + 4], c = v[k * 6 + 5];
          pos[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
          pos[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          pos[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
          const nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c;
          const l = Math.hypot(nx, ny, nz) || 1;
          nrm[k * 3] = nx / l; nrm[k * 3 + 1] = ny / l; nrm[k * 3 + 2] = nz / l;
        }
        parts.push({ pos, nrm, idx: new Uint32Array(ix), color: [pg.color.x, pg.color.y, pg.color.z, pg.color.w] });
        g.delete?.();
      }
      if (parts.length) elements.set(mesh.expressID, { id: mesh.expressID, parts, attrs: {} });
    });
    // attributes: the IFC class, the element's own direct attributes, and its level (spatial container)
    const levelOf = new Map<number, string>();
    const rels = api.GetLineIDsWithType(mid, W.IFCRELCONTAINEDINSPATIALSTRUCTURE);
    for (let i = 0; i < rels.size(); i++) {
      const r = api.GetLine(mid, rels.get(i));
      const host = api.GetLine(mid, r.RelatingStructure.value);
      for (const e of r.RelatedElements ?? []) levelOf.set(e.value, String(val(host.Name) ?? val(host.LongName) ?? "Level"));
    }
    for (const el of elements.values()) {
      const line = api.GetLine(mid, el.id);
      const attrs: Attrs = { "IFC class": api.GetNameFromTypeCode(api.GetLineType(mid, el.id)) };
      for (const [k, v] of Object.entries(line ?? {})) {
        if (k === "expressID" || k === "type") continue;
        const x = val(v);
        if (x != null && x !== "") attrs[k] = x;
      }
      attrs.Level = levelOf.get(el.id) ?? null;
      el.attrs = attrs;
    }
    // georeference: the site's latitude / longitude / elevation
    let georef: Georef = { lng: fallback.lng, lat: fallback.lat, alt: 0, known: false };
    const sites = api.GetLineIDsWithType(mid, W.IFCSITE);
    if (sites.size()) {
      const s = api.GetLine(mid, sites.get(0));
      const lat = dms(s.RefLatitude), lng = dms(s.RefLongitude);
      if (lat != null && lng != null && Math.abs(lat) > 1e-9 && Math.abs(lng) > 1e-9) georef = { lng, lat, alt: Number(val(s.RefElevation) ?? 0), known: true };
    }
    const levels = [...new Set([...levelOf.values()])];
    return { name, elements, georef, levels };
  } finally {
    api.CloseModel(mid);
  }
}
