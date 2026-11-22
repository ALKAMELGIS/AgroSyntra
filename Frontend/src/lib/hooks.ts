import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Job } from "./api";
import { useToast } from "@/design-system/components";

/** Minimal data-fetching hook: re-runs when `path` changes; `null` path disables. */
/** Answers kept for this tab (opt-in): going back to a period shows it at once while it is checked again. */
const apiCache = new Map<string, unknown>();
export const clearApiCache = () => apiCache.clear();

export function useApi<T>(path: string | null, deps: unknown[] = [], opts?: { cache?: boolean }) {
  const cached = opts?.cache && path ? (apiCache.get(path) as T | undefined) : undefined;
  const [data, setData] = useState<T | undefined>(cached);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path && cached === undefined);
  const seq = useRef(0);

  const cache = !!opts?.cache;
  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!path) { setLoading(false); return; }
    const id = ++seq.current;
    const hit = cache ? (apiCache.get(path) as T | undefined) : undefined;
    if (hit !== undefined) { setData(hit); setError(null); }
    if (!opts?.silent && hit === undefined) setLoading(true);
    try {
      const d = await api<T>(path);
      if (cache) { apiCache.set(path, d); if (apiCache.size > 60) apiCache.delete(apiCache.keys().next().value as string); }
      if (id === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (id === seq.current) setError(e as ApiError);
    } finally {
      if (id === seq.current && !opts?.silent) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, cache, ...deps]);

  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, reloadSilent: () => load({ silent: true }), setData };
}

/** Polls a background job until it finishes. */
export function useJob(jobId: string | null, onDone?: (j: Job) => void, pollMs = 2000) {
  const [job, setJob] = useState<Job | null>(null);
  const cb = useRef(onDone);
  cb.current = onDone;
  useEffect(() => {
    if (!jobId) { setJob(null); return; }
    let stop = false;
    const tick = async () => {
      try {
        const j = await api<Job>(`/jobs/${jobId}`);
        if (stop) return;
        setJob(j);
        if (j.status === "succeeded" || j.status === "failed" || j.status === "cancelled") { cb.current?.(j); return; }
      } catch { /* transient */ }
      if (!stop) setTimeout(tick, pollMs);
    };
    tick();
    return () => { stop = true; };
  }, [jobId, pollMs]);
  return job;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}

/** Debounced value (e.g. live server preview while the user types rates). */
export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** localStorage-backed state for per-browser UI conveniences (panel sizes, collapsed groups, hidden fields). */
export function useLocalState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback((next: T | ((p: T) => T)) => {
    setV((prev) => {
      const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* storage unavailable */ }
      return val;
    });
  }, [key]);
  return [v, set];
}

/**
 * The one way to run a user action: await it, toast the success message (if any), toast the error otherwise.
 * Replaces the repeated `try { … } catch (e) { toast(errorMessage(e), true); }` blocks.
 */
export function useRun() {
  const toast = useToast();
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(errorMessage(e), true); return undefined; }
  }, [toast]);
}
