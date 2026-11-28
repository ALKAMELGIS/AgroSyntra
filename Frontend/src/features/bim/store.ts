/**
 * The open BIM model and its edits: selection, transforms baked into the element geometry, the model's placement on
 * the map, 80 undo steps, and an autosave to this browser (IndexedDB) that brings the model and its edits back after a
 * reload. The 3D layer, the plan outline, the tree and the precision panel all read this one store.
 */
import { useSyncExternalStore } from "react";
import { Matrix3, Matrix4, Vector3 } from "three";
import { loadIfc, type BimModel, type Element, type Part } from "./ifc";

export type Place = { th: number; tx: number; ty: number; u: number }; // turn about the vertical (rad), east / north shift and lift (m)
export type Tool = "select" | "move" | "rotate" | "scale";
type Step = { kind: "parts"; ids: number[]; before: (Part[] | null)[]; after: (Part[] | null)[] } | { kind: "place"; from: Place; to: Place };
export type Box = { min: [number, number, number]; max: [number, number, number] }; // model frame (x east, y up, z −north)

export type BimState = {
  model: BimModel | null; place: Place; selected: number[]; tool: Tool; editing: boolean;
  /** bumped on every geometry change; `changed` lists the elements whose buckets must be rebuilt (null: all) */
  rev: number; changed: number[] | null; canUndo: boolean; canRedo: boolean; loading: boolean; error: string | null; message: string | null;
};
const ZERO: Place = { th: 0, tx: 0, ty: 0, u: 0 };
let st: BimState = { model: null, place: ZERO, selected: [], tool: "select", editing: false, rev: 0, changed: null, canUndo: false, canRedo: false, loading: false, error: null, message: null };
const subs = new Set<() => void>();
const undo: Step[] = [], redo: Step[] = [];
const MAX_STEPS = 80, MAX_SEL = 2000;
let bytes: Uint8Array | null = null;
const edited = new Set<number>(); // elements whose parts differ from the file (or were deleted)

function set(p: Partial<BimState>) {
  st = { ...st, ...p, canUndo: undo.length > 0, canRedo: redo.length > 0 };
  subs.forEach((f) => f());
}
export const bim = () => st;
export function useBim(): BimState {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st);
}

// ------------------------------------------------------------------ geometry helpers
const cloneParts = (ps: Part[]): Part[] => ps.map((p) => ({ pos: p.pos.slice(), nrm: p.nrm.slice(), idx: p.idx.slice(), color: [...p.color] as Part["color"] }));
/** Bake a transform into parts: positions × M, normals × the normal matrix (renormalised), winding flipped for a mirror. */
export function bake(ps: Part[], m: Matrix4): Part[] {
  const nm = new Matrix3().getNormalMatrix(m), e = m.elements, n = nm.elements, flip = m.determinant() < 0;
  return ps.map((p) => {
    const pos = new Float32Array(p.pos.length), nrm = new Float32Array(p.nrm.length);
    for (let i = 0; i < p.pos.length; i += 3) {
      const x = p.pos[i], y = p.pos[i + 1], z = p.pos[i + 2];
      pos[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
      pos[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      pos[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const a = p.nrm[i], b = p.nrm[i + 1], c = p.nrm[i + 2];
      const nx = n[0] * a + n[3] * b + n[6] * c, ny = n[1] * a + n[4] * b + n[7] * c, nz = n[2] * a + n[5] * b + n[8] * c;
      const l = Math.hypot(nx, ny, nz) || 1;
      nrm[i] = nx / l; nrm[i + 1] = ny / l; nrm[i + 2] = nz / l;
    }
    let idx = p.idx;
    if (flip) { idx = p.idx.slice(); for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } }
    return { pos, nrm, idx, color: p.color };
  });
}
export function boxOf(ids: number[]): Box | null {
  const m = st.model;
  if (!m) return null;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const id of ids) for (const p of m.elements.get(id)?.parts ?? []) for (let i = 0; i < p.pos.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = p.pos[i + k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return mn[0] === Infinity ? null : { min: mn as Box["min"], max: mx as Box["max"] };
}
/** The base centre of a box: centre in plan, bottom in height (model frame). */
export const baseOf = (b: Box) => new Vector3((b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2);
/** East / north / up ↔ the model frame (x = east, y = up, z = −north). */
export const enuToModel = (e: number, n: number, u: number) => new Vector3(e, u, -n);

// ------------------------------------------------------------------ edits (all undoable)
function record(ids: number[], next: (Part[] | null)[], message?: string) {
  const m = st.model!;
  const before = ids.map((id) => (m.elements.get(id) ? cloneParts(m.elements.get(id)!.parts) : null));
  apply(ids, next);
  undo.push({ kind: "parts", ids, before, after: next.map((x) => (x ? cloneParts(x) : null)) });
  if (undo.length > MAX_STEPS) undo.shift();
  redo.length = 0;
  set({ message: message ?? null });
  save();
}
function apply(ids: number[], parts: (Part[] | null)[]) {
  const m = st.model!;
  ids.forEach((id, i) => {
    const p = parts[i];
    const el = m.elements.get(id) ?? deletedEls.get(id);
    if (!p) { if (m.elements.has(id)) { deletedEls.set(id, m.elements.get(id)!); m.elements.delete(id); } }
    else if (el) { el.parts = p; m.elements.set(id, el); deletedEls.delete(id); }
    edited.add(id);
  });
  set({ rev: st.rev + 1, changed: ids, selected: st.selected.filter((id) => m.elements.has(id)) });
}
const deletedEls = new Map<number, Element>();

/** Apply a transform (model frame) to elements and bake it. */
export function transform(ids: number[], mtx: Matrix4, message?: string) {
  const m = st.model;
  if (!m || !ids.length) return;
  record(ids, ids.map((id) => bake(m.elements.get(id)!.parts, mtx)), message);
}
export function moveBy(ids: number[], de: number, dn: number, du: number) {
  const d = enuToModel(de, dn, du);
  transform(ids, new Matrix4().makeTranslation(d.x, d.y, d.z));
}
/** Turn about the vertical through the selection's base centre (degrees, counter-clockwise seen from above). */
export function rotateBy(ids: number[], deg: number, about?: Vector3) {
  const b = boxOf(ids);
  if (!b) return;
  const p = about ?? baseOf(b);
  transform(ids, new Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new Matrix4().makeRotationY((deg * Math.PI) / 180)).multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
}
/** Scale about the base centre (east, north, up factors). */
export function scaleBy(ids: number[], se: number, sn: number, su: number) {
  const b = boxOf(ids);
  if (!b || [se, sn, su].some((x) => !Number.isFinite(x) || x === 0)) return;
  const p = baseOf(b);
  transform(ids, new Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new Matrix4().makeScale(se, su, sn)).multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
}
/** Put the base centre at east / north / up (model metres). */
export function setBase(ids: number[], e: number, n: number, u: number) {
  const b = boxOf(ids);
  if (!b) return;
  const p = baseOf(b);
  moveBy(ids, e - p.x, n - -p.z, u - p.y);
}
/** New size along east / north / up, stretching away from the far (min) face. */
export function setSize(ids: number[], se: number, sn: number, su: number) {
  const b = boxOf(ids);
  if (!b) return;
  const cur = [b.max[0] - b.min[0], b.max[2] - b.min[2], b.max[1] - b.min[1]];
  const f = [se, sn, su].map((v, i) => (cur[i] > 1e-9 && v > 0 ? v / cur[i] : 1));
  // fixed: west (min x), south (max z, since z = −north), bottom (min y)
  const p = new Vector3(b.min[0], b.min[1], b.max[2]);
  transform(ids, new Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new Matrix4().makeScale(f[0], f[2], f[1])).multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
}
export function remove(ids: number[]) {
  if (!st.model || !ids.length) return;
  record(ids, ids.map(() => null), `${ids.length} deleted`);
}
export function undoStep() {
  const s = undo.pop();
  if (!s) return;
  redo.push(s);
  if (s.kind === "parts") apply(s.ids, s.before.map((x) => (x ? cloneParts(x) : null)));
  else setPlace(s.from, false);
  set({});
  save();
}
export function redoStep() {
  const s = redo.pop();
  if (!s) return;
  undo.push(s);
  if (s.kind === "parts") apply(s.ids, s.after.map((x) => (x ? cloneParts(x) : null)));
  else setPlace(s.to, false);
  set({});
  save();
}

// ------------------------------------------------------------------ the whole model's placement (georeference, not meshes)
export function setPlace(p: Place, recordIt = true) {
  if (recordIt) { undo.push({ kind: "place", from: st.place, to: p }); if (undo.length > MAX_STEPS) undo.shift(); redo.length = 0; }
  set({ place: p });
  save();
}
export const resetPlace = () => setPlace(ZERO);

// ------------------------------------------------------------------ selection and tools
export function select(ids: number[], mode: "new" | "toggle" = "new") {
  const m = st.model;
  if (!m) return;
  let next = mode === "new" ? ids : st.selected.includes(ids[0]) && ids.length === 1 ? st.selected.filter((x) => x !== ids[0]) : [...new Set([...st.selected, ...ids])];
  next = next.filter((id) => m.elements.has(id));
  const over = next.length > MAX_SEL;
  set({ selected: over ? next.slice(0, MAX_SEL) : next, message: over ? `At most ${MAX_SEL} elements can be selected` : null });
}
export const setTool = (tool: Tool) => set({ tool });
export const setEditing = (editing: boolean) => set({ editing, tool: editing ? st.tool : "select", selected: editing ? st.selected : st.selected });
export const say = (message: string | null) => set({ message });

// ------------------------------------------------------------------ open, close, autosave (IndexedDB)
const DB = "ags-bim", STORE = "models", KEY = "current";
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function put(v: unknown) {
  const d = await idb();
  await new Promise<void>((res, rej) => { const t = d.transaction(STORE, "readwrite"); t.objectStore(STORE).put(v, KEY); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
async function get(): Promise<Saved | undefined> {
  const d = await idb();
  return new Promise((res, rej) => { const r = d.transaction(STORE).objectStore(STORE).get(KEY); r.onsuccess = () => res(r.result as Saved | undefined); r.onerror = () => rej(r.error); });
}
type Saved = { name: string; bytes: Uint8Array; count: number; place: Place; edits: [number, Part[] | null][]; fallback: { lng: number; lat: number } };
let fallbackLL = { lng: 0, lat: 0 }, loadCount = 0, saveTimer = 0;
function save() {
  if (!bytes || !st.model) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const m = st.model, b = bytes;
    if (!m || !b) return;
    const edits: Saved["edits"] = [...edited].map((id) => [id, m.elements.get(id)?.parts ?? null]);
    void put({ name: m.name, bytes: b, count: loadCount, place: st.place, edits, fallback: fallbackLL } satisfies Saved).catch(() => undefined);
  }, 600);
}
async function open(b: Uint8Array, name: string, fallback: { lng: number; lat: number }, saved?: Saved) {
  set({ loading: true, error: null });
  try {
    const model = await loadIfc(b, name, fallback);
    bytes = b; fallbackLL = fallback; loadCount = model.elements.size;
    undo.length = 0; redo.length = 0; edited.clear(); deletedEls.clear();
    let place = ZERO;
    if (saved && saved.count === loadCount) {
      place = saved.place; // placement first, then shapes / deletions
      for (const [id, parts] of saved.edits) {
        edited.add(id);
        const el = model.elements.get(id);
        if (!parts) { if (el) { deletedEls.set(id, el); model.elements.delete(id); } } else if (el) el.parts = parts;
      }
    }
    set({ model, place, selected: [], loading: false, rev: st.rev + 1, changed: null, message: null });
    if (!saved) save();
  } catch (e) {
    set({ loading: false, error: e instanceof Error ? e.message : String(e) });
  }
}
export async function openFile(file: File, fallback: { lng: number; lat: number }) {
  await open(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.ifc$/i, ""), fallback);
}
/** The model saved in this browser, with its edits (once per page). */
let restored = false;
export async function restore() {
  if (restored || st.model) return;
  restored = true;
  try {
    const s = await get();
    if (s?.bytes) await open(s.bytes, s.name, s.fallback, s);
  } catch { /* storage blocked */ }
}
export async function closeModel() {
  bytes = null;
  undo.length = 0; redo.length = 0; edited.clear();
  set({ model: null, selected: [], place: ZERO, editing: false, rev: st.rev + 1, changed: null });
  try { const d = await idb(); d.transaction(STORE, "readwrite").objectStore(STORE).delete(KEY); } catch { /* nothing saved */ }
}
/** Back to the file: every element edit and the placement undone (one undoable step). */
export function discardEdits() {
  if (!bytes || !st.model) return;
  const b = bytes, name = st.model.name;
  edited.clear();
  void open(b, name, fallbackLL);
}
