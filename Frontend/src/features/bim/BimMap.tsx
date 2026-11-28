/**
 * The open BIM model on the fields map: the three.js layer, its plan outline (one footprint per element, recomputed
 * after every edit), picking, the transform gizmo (move on the axes or the ground, turn about the vertical, scale) and
 * the edit toolbar with its keys. The gizmo works with rays in the model frame, so a drag follows the pointer exactly
 * at any tilt; on release the transform is baked into the geometry as one undoable step.
 */
import { Box as BoxIcon, Maximize2, MousePointer2, Move, Redo2, RotateCw, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import { MercatorCoordinate } from "maplibre-gl";
import { currentLang } from "@/lib/i18n";
import { BimLayer, modelMatrix } from "./render";
import { baseOf, bim, boxOf, redoStep, remove, select, setTool, transform, undoStep, useBim, type Tool } from "./store";
import { registerBimPick } from "./bridge";
import "./bim.css";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
let layer: BimLayer | null = null;
let quietUntil = 0; // the click that ends a gizmo drag is not a pick

/** Model frame → [lng, lat] (on the ground) for the model's current placement. */
export function toLngLat(p: THREE.Vector3): [number, number] {
  const s = bim();
  const m = s.model!;
  const w = new THREE.Vector3(p.x, 0, p.z).applyMatrix4(modelMatrix(m.georef, s.place));
  const ll = new MercatorCoordinate(w.x, w.y, 0).toLngLat();
  return [ll.lng, ll.lat];
}

/** Map click while a model is open: an element under the pointer is selected (Shift / Ctrl add or remove). True = handled. */
export function bimPick(pt: { x: number; y: number }, ev: MouseEvent): boolean {
  const s = bim();
  if (!layer || !s.model) return false;
  if (Date.now() < quietUntil) return true;
  const hit = layer.pick(pt.x, pt.y);
  if (hit) { select([hit.id], ev.shiftKey || ev.ctrlKey || ev.metaKey ? "toggle" : "new"); return true; }
  if (s.editing && s.selected.length) { select([]); return true; }
  return false;
}

registerBimPick(bimPick);

/** Frame the selection (else the whole model). */
export function zoomToSelection(map: MlMap | null) {
  const s = bim();
  if (!map || !s.model) return;
  const b = boxOf(s.selected.length ? s.selected : [...s.model.elements.keys()]);
  if (!b) return;
  const pts = [[b.min[0], b.min[2]], [b.max[0], b.min[2]], [b.max[0], b.max[2]], [b.min[0], b.max[2]]].map(([x, z]) => toLngLat(new THREE.Vector3(x, 0, z)));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  // phones: the panel is a sheet over the lower half of the map
  const phone = window.matchMedia("(max-width: 860px)").matches;
  const pad = phone ? { top: 80, left: 40, right: 70, bottom: Math.round(Math.min(window.innerHeight * 0.52, 560)) + 30 } : 120;
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: pad, maxZoom: 19.5, duration: 600 });
}

const hull = (pts: [number, number][]) => {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], up: [number, number][] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
};
/** Each element's plan footprint (convex hull of its vertices, east / north) as map features. */
export function planOutline(): GeoJSON.FeatureCollection {
  const s = bim();
  if (!s.model) return { type: "FeatureCollection", features: [] };
  const w = modelMatrix(s.model.georef, s.place);
  const toLL = (x: number, z: number): [number, number] => { const v = new THREE.Vector3(x, 0, z).applyMatrix4(w); const ll = new MercatorCoordinate(v.x, v.y, 0).toLngLat(); return [ll.lng, ll.lat]; };
  const features: GeoJSON.Feature[] = [];
  for (const el of s.model.elements.values()) {
    const pts: [number, number][] = [];
    for (const p of el.parts) for (let i = 0; i < p.pos.length; i += 3) pts.push([Math.round(p.pos[i] * 1000) / 1000, Math.round(p.pos[i + 2] * 1000) / 1000]);
    const h = hull(pts);
    if (h.length < 3) continue;
    const ring = h.map(([x, z]) => toLL(x, z));
    features.push({ type: "Feature", id: el.id, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] },
      properties: { id: el.id, name: String(el.attrs.Name ?? ""), sel: s.selected.includes(el.id) ? 1 : 0 } });
  }
  return { type: "FeatureCollection", features };
}

type Drag = { kind: "axis" | "plane" | "rotate" | "scale" | "uscale"; axis: THREE.Vector3; pivot: THREE.Vector3; start: number | THREE.Vector3; id: number };
const AX = { e: new THREE.Vector3(1, 0, 0), n: new THREE.Vector3(0, 0, -1), u: new THREE.Vector3(0, 1, 0) };
const COLORS = { e: "#E5484D", n: "#30A46C", u: "#3E63DD" };

/** Closest parameter on the line P + s·A to a ray. */
function lineParam(p: THREE.Vector3, a: THREE.Vector3, ray: THREE.Ray): number {
  const w0 = p.clone().sub(ray.origin), b = a.dot(ray.direction), c = ray.direction.dot(ray.direction), d = a.dot(w0), e = ray.direction.dot(w0);
  const den = a.dot(a) * c - b * b;
  return Math.abs(den) < 1e-12 ? 0 : (b * e - c * d) / den;
}
const onPlane = (ray: THREE.Ray, y: number) => {
  const t = Math.abs(ray.direction.y) < 1e-9 ? NaN : (y - ray.origin.y) / ray.direction.y;
  return Number.isFinite(t) && t > 0 ? ray.at(t, new THREE.Vector3()) : null;
};

export function BimMap({ map, active }: { map: MlMap | null; active: boolean }) {
  const s = useBim();
  const [, setTick] = useState(0);
  const drag = useRef<Drag | null>(null);
  const seenRev = useRef(-1);
  // the map must not start panning under a gizmo handle or the toolbar: MapLibre listens to mouse / touch events on its
  // container, React to pointer events at the root — stop only the former where they start
  const stopMap = useRef<(el: Element | null) => void>((el) => {
    if (!el || (el as HTMLElement).dataset.stopMap) return;
    (el as HTMLElement).dataset.stopMap = "1";
    for (const t of ["mousedown", "touchstart", "dblclick", "wheel"]) el.addEventListener(t, (e) => { if ((e.target as Element).closest(".bim-gz-h, .bim-gz-plane, .bim-gz-ring, .bim-bar")) e.stopPropagation(); }, { passive: true });
  });
  // the layer follows the model
  useEffect(() => {
    if (!map || !s.model) return;
    const l = new BimLayer();
    layer = l;
    l.model = s.model; l.place = s.place; l.selected = new Set(s.selected);
    let raf = 0;
    l.onRender = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setTick((t) => t + 1); }); };
    const add = () => { if (!map.getLayer(l.id)) map.addLayer(l); l.update(null); seenRev.current = bim().rev; };
    try { add(); } catch { map.once("idle", add); } // the fields map is ready by the time the Models tool opens
    if (!map.getSource("bim-plan")) {
      map.addSource("bim-plan", { type: "geojson", data: planOutline() });
      map.addLayer({ id: "bim-plan-fill", type: "fill", source: "bim-plan", paint: { "fill-color": ["case", ["==", ["get", "sel"], 1], "#22D3EE", "#F2F4F3"], "fill-opacity": ["case", ["==", ["get", "sel"], 1], 0.28, 0.12] } });
      map.addLayer({ id: "bim-plan-line", type: "line", source: "bim-plan", paint: { "line-color": ["case", ["==", ["get", "sel"], 1], "#22D3EE", "#FFFFFF"], "line-width": 1.2, "line-opacity": 0.9 } });
    }
    return () => {
      cancelAnimationFrame(raf);
      layer = null;
      try { if (map.getLayer(l.id)) map.removeLayer(l.id); for (const id of ["bim-plan-line", "bim-plan-fill"]) if (map.getLayer(id)) map.removeLayer(id); if (map.getSource("bim-plan")) map.removeSource("bim-plan"); } catch { /* map gone */ }
    };
  }, [map, s.model]); // eslint-disable-line react-hooks/exhaustive-deps
  // geometry, placement and selection → layer and plan outline
  useEffect(() => {
    if (!layer || !map) return;
    layer.place = s.place;
    layer.setSelected(s.selected);
    if (seenRev.current !== s.rev) { seenRev.current = s.rev; layer.update(s.changed); }
    (map.getSource("bim-plan") as GeoJSONSource | undefined)?.setData(planOutline());
    map.triggerRepaint();
  }, [map, s.rev, s.place, s.selected]); // eslint-disable-line react-hooks/exhaustive-deps

  // keys (while the Models tool is open)
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      const st = bim();
      if (!st.model) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); undoStep(); }
      else if (mod && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); redoStep(); }
      else if (mod && k === "a" && st.editing) { e.preventDefault(); select([...st.model.elements.keys()]); }
      else if (mod) return;
      else if (k === "escape") { if (drag.current) return; if (st.tool !== "select") setTool("select"); else select([]); }
      else if (k === "f") zoomToSelection(map);
      else if (!st.editing) return;
      else if (k === "q") setTool("select");
      else if (k === "w") setTool("move");
      else if (k === "e") setTool("rotate");
      else if (k === "r") setTool("scale");
      else if ((k === "delete" || k === "backspace") && st.selected.length) { e.preventDefault(); remove(st.selected); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [active, map]);

  // ---------------------------------------------------------------- gizmo
  const box = useMemo(() => (s.selected.length ? boxOf(s.selected) : null), [s.selected, s.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!map || !s.model || !layer || !active || !layer.ready) return null;
  const L0 = layer;
  const container = map.getCanvasContainer();
  const show = s.editing && box && s.tool !== "select";
  let gizmo: React.ReactNode = null;
  if (show) {
    const pivot = baseOf(box!);
    const p0 = L0.project(pivot);
    const p1 = L0.project(pivot.clone().add(AX.e));
    if (p0 && p1) {
      const pxPerM = Math.max(1e-3, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const len = Math.min(60, Math.max(4, 90 / pxPerM));
      const end = (a: THREE.Vector3) => L0.project(pivot.clone().addScaledVector(a, len));
      const begin = (e: React.PointerEvent, d: Omit<Drag, "id">) => {
        e.preventDefault(); e.stopPropagation();
        (e.target as Element).setPointerCapture(e.pointerId);
        drag.current = { ...d, id: e.pointerId };
      };
      const ptr = (e: React.PointerEvent) => { const r = container.getBoundingClientRect(); return L0.ray(e.clientX - r.left, e.clientY - r.top); };
      const matrixFor = (e: React.PointerEvent): THREE.Matrix4 | null => {
        const d = drag.current;
        if (!d) return null;
        const ray = ptr(e);
        const at = (P: THREE.Vector3) => new THREE.Matrix4().makeTranslation(P.x, P.y, P.z);
        if (d.kind === "axis") { let t = lineParam(d.pivot, d.axis, ray) - (d.start as number); if (e.shiftKey) t = Math.round(t / 0.5) * 0.5; const v = d.axis.clone().multiplyScalar(t); return new THREE.Matrix4().makeTranslation(v.x, v.y, v.z); }
        if (d.kind === "plane") { const q = onPlane(ray, d.pivot.y); if (!q) return null; const v = q.sub(d.start as THREE.Vector3); if (e.shiftKey) { v.x = Math.round(v.x / 0.5) * 0.5; v.z = Math.round(v.z / 0.5) * 0.5; } return new THREE.Matrix4().makeTranslation(v.x, 0, v.z); }
        if (d.kind === "rotate") {
          const q = onPlane(ray, d.pivot.y); if (!q) return null;
          let a = Math.atan2(-(q.z - d.pivot.z), q.x - d.pivot.x) - (d.start as number);
          if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
          return at(d.pivot).multiply(new THREE.Matrix4().makeRotationY(a)).multiply(at(d.pivot.clone().negate()));
        }
        if (d.kind === "scale") { const t = lineParam(d.pivot, d.axis, ray); const f = Math.max(0.01, t / (d.start as number)); const sc = new THREE.Vector3(1, 1, 1); if (d.axis.x) sc.x = f; else if (d.axis.y) sc.y = f; else sc.z = f; return at(d.pivot).multiply(new THREE.Matrix4().makeScale(sc.x, sc.y, sc.z)).multiply(at(d.pivot.clone().negate())); }
        const q = onPlane(ray, d.pivot.y); if (!q) return null;
        const f = Math.max(0.01, q.distanceTo(d.pivot) / (d.start as number));
        return at(d.pivot).multiply(new THREE.Matrix4().makeScale(f, f, f)).multiply(at(d.pivot.clone().negate()));
      };
      const move = (e: React.PointerEvent) => { if (!drag.current || drag.current.id !== e.pointerId) return; L0.drag = matrixFor(e); map.triggerRepaint(); };
      const end_ = (e: React.PointerEvent) => {
        if (!drag.current || drag.current.id !== e.pointerId) return;
        const m = matrixFor(e);
        drag.current = null; L0.drag = null; quietUntil = Date.now() + 400;
        if (m && !m.equals(new THREE.Matrix4())) transform(bim().selected, m);
        map.triggerRepaint();
      };
      const handlers = { onPointerMove: move, onPointerUp: end_, onPointerCancel: end_ };
      const axes = (["e", "n", "u"] as const).map((k) => ({ k, a: AX[k], p: end(AX[k]) })).filter((x) => x.p);
      if (s.tool === "move") {
        const planeSq = [[0.25, 0.25], [0.45, 0.25], [0.45, 0.45], [0.25, 0.45]].map(([a, b]) => L0.project(pivot.clone().addScaledVector(AX.e, a * len).addScaledVector(AX.n, b * len)));
        gizmo = <>
          {planeSq.every(Boolean) && <polygon className="bim-gz-plane" points={planeSq.map((p) => `${p!.x},${p!.y}`).join(" ")} {...handlers}
            onPointerDown={(e) => { const q = onPlane(ptr(e), pivot.y); if (q) begin(e, { kind: "plane", axis: AX.u, pivot, start: q }); }}><title>{L("Move on the ground", "تحريك على الأرض")}</title></polygon>}
          {axes.map(({ k, a, p }) => (
            <g key={k}>
              <line x1={p0.x} y1={p0.y} x2={p!.x} y2={p!.y} stroke={COLORS[k]} strokeWidth="3" />
              <circle className="bim-gz-h" cx={p!.x} cy={p!.y} r="9" fill={COLORS[k]} {...handlers}
                onPointerDown={(e) => begin(e, { kind: "axis", axis: a, pivot, start: lineParam(pivot, a, ptr(e)) })}><title>{L(`Move along ${k === "e" ? "east" : k === "n" ? "north" : "up"}`, `تحريك ${k === "e" ? "شرقاً" : k === "n" ? "شمالاً" : "للأعلى"}`)} (Shift: 0.5 m)</title></circle>
            </g>
          ))}
        </>;
      } else if (s.tool === "rotate") {
        const ring = Array.from({ length: 49 }, (_, i) => L0.project(pivot.clone().addScaledVector(AX.e, Math.cos((i / 48) * 2 * Math.PI) * len).addScaledVector(AX.n, Math.sin((i / 48) * 2 * Math.PI) * len)));
        if (ring.every(Boolean)) gizmo = <polyline className="bim-gz-ring" points={ring.map((p) => `${p!.x},${p!.y}`).join(" ")} {...handlers}
          onPointerDown={(e) => { const q = onPlane(ptr(e), pivot.y); if (q) begin(e, { kind: "rotate", axis: AX.u, pivot, start: Math.atan2(-(q.z - pivot.z), q.x - pivot.x) }); }}><title>{L("Turn about the vertical (Shift: 15°)", "تدوير حول المحور الرأسي (Shift: 15°)")}</title></polyline>;
      } else if (s.tool === "scale") {
        gizmo = <>
          {axes.map(({ k, a, p }) => (
            <g key={k}>
              <line x1={p0.x} y1={p0.y} x2={p!.x} y2={p!.y} stroke={COLORS[k]} strokeWidth="3" />
              <rect className="bim-gz-h" x={p!.x - 8} y={p!.y - 8} width="16" height="16" fill={COLORS[k]} {...handlers}
                onPointerDown={(e) => { const t = lineParam(pivot, a, ptr(e)); if (Math.abs(t) > 1e-6) begin(e, { kind: "scale", axis: a, pivot, start: t }); }}><title>{L("Scale on this axis", "تغيير الحجم على هذا المحور")}</title></rect>
            </g>
          ))}
          <circle className="bim-gz-h" cx={p0.x} cy={p0.y} r="10" fill="#FFFFFF" stroke="#101828" strokeWidth="2" {...handlers}
            onPointerDown={(e) => { const q = onPlane(ptr(e), pivot.y); const d0 = q ? q.distanceTo(pivot) : 0; if (d0 > 1e-6) begin(e, { kind: "uscale", axis: AX.u, pivot, start: d0 }); }}><title>{L("Scale evenly", "تغيير الحجم بالتساوي")}</title></circle>
        </>;
      }
    }
  }
  const tools: [Tool, React.ReactNode, string, string][] = [
    ["select", <MousePointer2 size={18} key="s" />, L("Select", "تحديد"), "Q"], ["move", <Move size={18} key="m" />, L("Move", "تحريك"), "W"],
    ["rotate", <RotateCw size={18} key="r" />, L("Rotate", "تدوير"), "E"], ["scale", <Maximize2 size={18} key="c" />, L("Scale", "تغيير الحجم"), "R"],
  ];
  return createPortal(<>
    {s.editing && (
      <div ref={stopMap.current} className="bim-bar" role="toolbar" aria-label={L("Edit model", "تحرير النموذج")} data-no-i18n onPointerDown={(e) => e.stopPropagation()}>
        {tools.map(([t, icon, label, key]) => (
          <button key={t} type="button" aria-pressed={s.tool === t} title={`${label} (${key})`} aria-label={label} onClick={() => setTool(t)}>{icon}</button>
        ))}
        <span className="bim-bar-sep" />
        <button type="button" title={`${L("Undo", "تراجع")} (Ctrl+Z)`} aria-label={L("Undo", "تراجع")} disabled={!s.canUndo} onClick={undoStep}><Undo2 size={18} /></button>
        <button type="button" title={`${L("Redo", "إعادة")} (Ctrl+Y)`} aria-label={L("Redo", "إعادة")} disabled={!s.canRedo} onClick={redoStep}><Redo2 size={18} /></button>
        <span className="bim-bar-sep" />
        <button type="button" title={`${L("Zoom to", "تكبير إلى")} (F)`} aria-label={L("Zoom to", "تكبير إلى")} onClick={() => zoomToSelection(map)}><BoxIcon size={18} /></button>
        <button type="button" title={`${L("Delete", "حذف")} (Del)`} aria-label={L("Delete", "حذف")} disabled={!s.selected.length} onClick={() => remove(s.selected)}><Trash2 size={18} /></button>
        {s.message && <span className="bim-bar-msg" role="status">{s.message}</span>}
      </div>
    )}
    {gizmo && <svg ref={stopMap.current} className="bim-gizmo" aria-hidden>{gizmo}</svg>}
  </>, container);
}
