/**
 * The model on the map: a MapLibre custom layer drawing three.js in the map's own WebGL context. Elements are merged per
 * material (colour) bucket with a per-vertex element id; a selected element leaves its bucket (the `detached` set, like
 * hidden and deleted ones) and is drawn live in its own group with a cyan outline on top, so a drag moves only it and an
 * edit re-indexes only the buckets it touches. Picking casts a ray in the model frame through the inverse of the matrix
 * the layer last drew with.
 */
import * as THREE from "three";
import type { CustomLayerInterface, Map as MlMap } from "maplibre-gl";
import { MercatorCoordinate } from "maplibre-gl";
import type { BimModel, Part } from "./ifc";
import type { Place } from "./store";

type Bucket = { key: string; mesh: THREE.Mesh; ids: Set<number> };

/** The model frame → mercator matrix for a model anchored at `ll` and moved by `place`. */
export function modelMatrix(ll: { lng: number; lat: number; alt: number }, place: Place, ground = 0): THREE.Matrix4 {
  const mc = MercatorCoordinate.fromLngLat([ll.lng, ll.lat], ground);
  const s = mc.meterInMercatorCoordinateUnits();
  return new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z)
    .multiply(new THREE.Matrix4().makeScale(s, -s, s))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    .multiply(new THREE.Matrix4().makeTranslation(place.tx, place.u, -place.ty))
    .multiply(new THREE.Matrix4().makeRotationY(place.th));
}

export class BimLayer implements CustomLayerInterface {
  id = "bim-model";
  type = "custom" as const;
  renderingMode = "3d" as const;
  private map!: MlMap;
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private root = new THREE.Group();
  private live = new THREE.Group();
  private buckets = new Map<string, Bucket>();
  private liveMeshes = new Map<number, THREE.Object3D>();
  model: BimModel | null = null;
  place: Place = { th: 0, tx: 0, ty: 0, u: 0 };
  selected = new Set<number>();
  /** clip ← model frame, as last drawn (for picking and the gizmo) */
  clip = new THREE.Matrix4();
  /** a transform shown on the selection while it is dragged (model frame), baked on release */
  drag: THREE.Matrix4 | null = null;
  onRender?: () => void;

  constructor() {
    this.scene.add(this.root);
    this.root.add(this.live);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.4, 1, 0.6);
    this.scene.add(sun);
  }

  get ready() { return !!this.map; }

  onAdd(map: MlMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
    this.renderer.autoClear = false;
  }
  onRemove() {
    this.clear();
    this.renderer?.dispose();
  }

  private material(c: Part["color"]) {
    return new THREE.MeshLambertMaterial({ color: new THREE.Color(c[0], c[1], c[2]), transparent: c[3] < 0.999, opacity: c[3], side: THREE.DoubleSide });
  }
  private clear() {
    for (const b of this.buckets.values()) { b.mesh.geometry.dispose(); (b.mesh.material as THREE.Material).dispose(); this.root.remove(b.mesh); }
    this.buckets.clear();
    for (const o of this.liveMeshes.values()) this.disposeLive(o);
    this.liveMeshes.clear();
  }
  private disposeLive(o: THREE.Object3D) {
    o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); });
    this.live.remove(o);
  }
  private keyOf(c: Part["color"]) { return c.map((x) => x.toFixed(3)).join(","); }

  /** Rebuild the buckets holding `changed` elements (null: every bucket) and the live selection meshes. */
  update(changed: number[] | null) {
    const m = this.model;
    if (!m) { this.clear(); this.map?.triggerRepaint(); return; }
    // which buckets: every bucket an element is in now or was in before
    const touched = new Set<string>();
    if (!changed) { this.clear(); for (const el of m.elements.values()) for (const p of el.parts) touched.add(this.keyOf(p.color)); }
    else {
      for (const id of changed) {
        for (const b of this.buckets.values()) if (b.ids.has(id)) touched.add(b.key);
        for (const p of m.elements.get(id)?.parts ?? []) touched.add(this.keyOf(p.color));
      }
    }
    for (const key of touched) this.buildBucket(key);
    this.refreshLive();
    this.map?.triggerRepaint();
  }
  private buildBucket(key: string) {
    const m = this.model!;
    const old = this.buckets.get(key);
    if (old) { old.mesh.geometry.dispose(); (old.mesh.material as THREE.Material).dispose(); this.root.remove(old.mesh); this.buckets.delete(key); }
    const pos: number[] = [], nrm: number[] = [], eid: number[] = [], idx: number[] = [];
    const ids = new Set<number>();
    let color: Part["color"] | null = null;
    for (const el of m.elements.values()) {
      if (this.selected.has(el.id)) continue; // detached: drawn live
      for (const p of el.parts) {
        if (this.keyOf(p.color) !== key) continue;
        color = p.color;
        ids.add(el.id);
        const base = pos.length / 3;
        for (let i = 0; i < p.pos.length; i++) { pos.push(p.pos[i]); nrm.push(p.nrm[i]); }
        for (let i = 0; i < p.pos.length / 3; i++) eid.push(el.id);
        for (let i = 0; i < p.idx.length; i++) idx.push(base + p.idx[i]);
      }
    }
    if (!color || !idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute("eid", new THREE.Float32BufferAttribute(eid, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.material(color));
    this.root.add(mesh);
    this.buckets.set(key, { key, mesh, ids });
  }
  /** The selection, drawn on its own with an outline (selection changes re-index the buckets it leaves / joins). */
  setSelected(ids: number[]) {
    const next = new Set(ids);
    const moved = [...new Set([...this.selected, ...next])].filter((id) => this.selected.has(id) !== next.has(id));
    this.selected = next;
    if (moved.length) this.update(moved);
  }
  private refreshLive() {
    for (const o of this.liveMeshes.values()) this.disposeLive(o);
    this.liveMeshes.clear();
    const m = this.model;
    if (!m) return;
    for (const id of this.selected) {
      const el = m.elements.get(id);
      if (!el) continue;
      const grp = new THREE.Group();
      for (const p of el.parts) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(p.pos, 3));
        g.setAttribute("normal", new THREE.BufferAttribute(p.nrm, 3));
        g.setIndex(new THREE.BufferAttribute(p.idx, 1));
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, this.material(p.color));
        mesh.userData.eid = id;
        grp.add(mesh);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), new THREE.LineBasicMaterial({ color: 0x22d3ee, depthTest: false, transparent: true }));
        edges.renderOrder = 10;
        grp.add(edges);
      }
      this.live.add(grp);
      this.liveMeshes.set(id, grp);
    }
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: unknown) {
    const m = this.model;
    if (!m || !this.renderer) return;
    // mercator 0..1 → clip (the matrix MapLibre documents for simple custom layers)
    const a = args as { defaultProjectionData?: { mainMatrix: ArrayLike<number> }; modelViewProjectionMatrix?: ArrayLike<number> };
    const mvp = a.defaultProjectionData?.mainMatrix ?? a.modelViewProjectionMatrix ?? (args as ArrayLike<number>);
    const ground = this.map.getTerrain() ? (this.map.queryTerrainElevation([m.georef.lng, m.georef.lat]) ?? 0) : 0;
    const world = modelMatrix(m.georef, this.place, ground);
    this.clip = new THREE.Matrix4().fromArray(Array.from(mvp)).multiply(world);
    this.camera.projectionMatrix = this.clip;
    this.camera.projectionMatrixInverse.copy(this.clip).invert();
    this.live.matrixAutoUpdate = false;
    this.live.matrix.copy(this.drag ?? new THREE.Matrix4());
    this.live.matrixWorldNeedsUpdate = true;
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
    this.onRender?.();
  }

  /** Screen point (CSS px on the map canvas) → ray in the model frame. */
  ray(x: number, y: number): THREE.Ray {
    const c = this.map.getCanvas();
    const nx = (x / c.clientWidth) * 2 - 1, ny = 1 - (y / c.clientHeight) * 2;
    const inv = this.clip.clone().invert();
    const a = new THREE.Vector3(nx, ny, -1).applyMatrix4(inv), b = new THREE.Vector3(nx, ny, 1).applyMatrix4(inv);
    return new THREE.Ray(a, b.sub(a).normalize());
  }
  /** Model frame → screen point (CSS px), or null behind the camera. */
  project(p: THREE.Vector3): { x: number; y: number } | null {
    const v = new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(this.clip);
    if (v.w <= 0) return null;
    const c = this.map.getCanvas();
    return { x: ((v.x / v.w + 1) / 2) * c.clientWidth, y: ((1 - v.y / v.w) / 2) * c.clientHeight };
  }
  /** The element under a screen point (nearest hit), or null. */
  pick(x: number, y: number): { id: number; point: THREE.Vector3 } | null {
    if (!this.model) return null;
    const rc = new THREE.Raycaster();
    rc.ray.copy(this.ray(x, y));
    const objs: THREE.Object3D[] = [...[...this.buckets.values()].map((b) => b.mesh), ...[...this.liveMeshes.values()].flatMap((g) => g.children.filter((c) => (c as THREE.Mesh).isMesh && !(c as THREE.LineSegments).isLineSegments))];
    this.root.updateMatrixWorld(true);
    const hit = rc.intersectObjects(objs, false)[0];
    if (!hit) return null;
    const mesh = hit.object as THREE.Mesh;
    if (mesh.userData.eid != null) return { id: mesh.userData.eid, point: hit.point };
    const e = mesh.geometry.getAttribute("eid");
    return e && hit.face ? { id: e.getX(hit.face.a), point: hit.point } : null;
  }
}
