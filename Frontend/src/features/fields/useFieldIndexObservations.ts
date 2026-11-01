import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { api, ApiError, type Observation } from "@/lib/api";
import type { FieldIndex } from "./indices";

/**
 * All stored index observations of a field — ONE request shared by every consumer (map layer, timeline dock,
 * Satellite tab, layer picker, bottom chart). A reload from any of them (e.g. after a new analysis) updates all.
 */
type Snap = { data: Observation[] | undefined; loading: boolean; error: ApiError | null };
type Entry = { snap: Snap; subs: Set<() => void>; seq: number; started: boolean };

const store = new Map<string, Entry>();
const EMPTY: Snap = { data: undefined, loading: false, error: null };

function entry(fieldId: string): Entry {
  let e = store.get(fieldId);
  if (!e) {
    e = { snap: { data: undefined, loading: true, error: null }, subs: new Set(), seq: 0, started: false };
    store.set(fieldId, e);
  }
  return e;
}

function set(e: Entry, patch: Partial<Snap>) {
  e.snap = { ...e.snap, ...patch };
  e.subs.forEach((f) => f());
}

async function load(fieldId: string, silent = false) {
  const e = entry(fieldId);
  e.started = true;
  const my = ++e.seq;
  if (!silent) set(e, { loading: true });
  try {
    const d = await api<Observation[]>(`/fields/${fieldId}/observations?indices=all`);
    if (my === e.seq) set(e, { data: d, error: null, loading: false });
  } catch (err) {
    if (my === e.seq) set(e, { error: err instanceof ApiError ? err : new ApiError(0, "network", String(err)), loading: false });
  }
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
    else if (first) void load(fieldId, true); // re-opened field: refresh quietly, show cached list meanwhile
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
