import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { forgetFieldDate } from "./fieldView";
import { api, ApiError, type Observation } from "@/lib/api";
import type { FieldIndex } from "./indices";
import { forgetSuperRes } from "./superres";

/**
 * All stored index observations of a field — ONE request shared by every consumer (map layer, timeline dock,
 * Satellite tab, layer picker, bottom chart). A reload from any of them (e.g. after a new analysis) updates all.
 */
type Snap = { data: Observation[] | undefined; loading: boolean; error: ApiError | null };
type Entry = { snap: Snap; subs: Set<() => void>; seq: number; started: boolean; at: number };

const store = new Map<string, Entry>();
const EMPTY: Snap = { data: undefined, loading: false, error: null };

function entry(fieldId: string): Entry {
  let e = store.get(fieldId);
  if (!e) {
    e = { snap: { data: undefined, loading: true, error: null }, subs: new Set(), seq: 0, started: false, at: 0 };
    store.set(fieldId, e);
  }
  return e;
}

function set(e: Entry, patch: Partial<Snap>) {
  e.snap = { ...e.snap, ...patch };
  e.subs.forEach((f) => f());
}

/* The last list of each field is kept in this browser (IndexedDB), so a reopened page draws its charts at once from it
   while the fresh list loads in the background. Only a cache: the server's answer always replaces it. */
const DB = "ags-obs", OS = "fields";
function idb(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(OS);
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
}
async function cacheGet(fieldId: string): Promise<Observation[] | null> {
  const db = await idb();
  if (!db) return null;
  return new Promise((res) => {
    try {
      const q = db.transaction(OS, "readonly").objectStore(OS).get(fieldId);
      q.onsuccess = () => res(Array.isArray(q.result) ? (q.result as Observation[]) : null);
      q.onerror = () => res(null);
    } catch { res(null); }
  });
}
async function cachePut(fieldId: string, d: Observation[]) {
  const db = await idb();
  try { db?.transaction(OS, "readwrite").objectStore(OS).put(d, fieldId); } catch { /* private mode / quota: no cache */ }
}

async function load(fieldId: string, silent = false) {
  const e = entry(fieldId);
  e.started = true;
  e.at = Date.now();
  const my = ++e.seq;
  if (!silent) set(e, { loading: true });
  if (!e.snap.data) { // first open in this tab: draw from the browser's copy while the server answers
    void cacheGet(fieldId).then((c) => { if (c && my === e.seq && !e.snap.data) set(e, { data: c }); });
  }
  try {
    const d = await api<Observation[]>(`/fields/${fieldId}/observations?indices=all`);
    if (my === e.seq) set(e, { data: d, error: null, loading: false });
    void cachePut(fieldId, d);
  } catch (err) {
    if (my === e.seq) set(e, { error: err instanceof ApiError ? err : new ApiError(0, "network", String(err)), loading: false });
  }
}

/** Start loading a field's list before any chart asks for it (the page knows the field long before its charts mount). */
export function prefetchFieldObservations(fieldId: string | null | undefined) {
  if (!fieldId || !/^[0-9a-f-]{36}$/i.test(fieldId)) return;
  const e = entry(fieldId);
  if (!e.started) void load(fieldId);
}

/** Patch one observation into the shared list (fresh analysis) without a round-trip. */
export function upsertObservation(fieldId: string, o: Observation) {
  const e = store.get(fieldId);
  if (!e?.snap.data) return;
  const rest = e.snap.data.filter((x) => !(x.scene_id === o.scene_id && x.index === o.index));
  set(e, { data: [...rest, o].sort((a, b) => a.date.localeCompare(b.date)) });
}

export function useFieldIndexObservations(fieldId: string | null) {
  const subscribe = useCallback((cb: () => void) => {
    if (!fieldId) return () => {};
    const e = entry(fieldId);
    const first = e.subs.size === 0;
    e.subs.add(cb);
    if (!e.started) void load(fieldId);
    else if (first && Date.now() - e.at > 15000) void load(fieldId, true); // re-opened field: refresh quietly, show cached list meanwhile
    return () => { e.subs.delete(cb); };
  }, [fieldId]);
  const snap = useSyncExternalStore(subscribe, () => (fieldId ? entry(fieldId).snap : EMPTY));
  useEffect(() => { if (fieldId && !entry(fieldId).started) void load(fieldId); }, [fieldId]);

  const reload = useCallback(() => (fieldId ? load(fieldId) : Promise.resolve()), [fieldId]);
  const reloadSilent = useCallback(() => (fieldId ? load(fieldId, true) : Promise.resolve()), [fieldId]);
  const byIndex = useMemo(() => {
    const m = new Map<string, Observation[]>();
    for (const o of snap.data ?? []) m.set(o.index, [...(m.get(o.index) ?? []), o]);
    return m;
  }, [snap.data]);
  const pick = useCallback((index: FieldIndex | string) => ({
    data: snap.data ? byIndex.get(index) ?? [] : undefined,
    loading: snap.loading,
    error: snap.error,
    reload,
    reloadSilent,
  }), [snap, byIndex, reload, reloadSilent]);
  const all = useMemo(() => ({ ...snap, reload, reloadSilent }), [snap, reload, reloadSilent]);
  return {
    pick, all, reloadAll: reload,
    reloadIndex: (_ix: FieldIndex) => { void reloadSilent(); },
    upsert: (o: Observation) => { if (fieldId) upsertObservation(fieldId, o); },
  };
}

/** The boundary changed: the stored observations described the old shape (the server dropped them). Empty the list
 *  now and read it again as the new shape's analysis lands (the server scans it right after the save). */
export function refreshFieldObservations(fieldId: string) {
  forgetSuperRes(fieldId);
  forgetFieldDate(fieldId);
  const e = store.get(fieldId);
  if (e) set(e, { data: [] });
  void cachePut(fieldId, []);
  void load(fieldId, true);
  for (const s of [15, 40, 90, 180]) window.setTimeout(() => void load(fieldId, true), s * 1000);
}
