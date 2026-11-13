/**
 * Offline field work: notes (with photos) created without signal are queued on the device (IndexedDB) and sent when
 * the connection returns. Each note carries a client id, so a retry after a lost response never creates a duplicate.
 * The last notes list per field is cached too, so notes stay visible in the field without internet.
 */
import { useMemo, useSyncExternalStore } from "react";
import { ApiError, api, type Note } from "./api";

type Queued = { client_id: string; body: Record<string, unknown>; photos: Blob[]; note_id?: string; created: string; error?: string };

const DB = "ags-offline";
const STORE = "outbox";
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: "client_id" }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => res(r.result);
    t.onerror = () => rej(t.error);
  });
}

let items: Queued[] = [];
let syncing = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function load() {
  try { items = (await tx<Queued[]>("readonly", (s) => s.getAll())) ?? []; } catch { items = []; }
  emit();
}

const put = (q: Queued) => tx("readwrite", (s) => s.put(q));
const remove = (id: string) => tx("readwrite", (s) => s.delete(id));

/** A failure that means "no connection" (retry later) rather than "the server refused this" (show the error). */
const offlineError = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 408;

async function sendOne(q: Queued): Promise<Note> {
  let note: Note | null = null;
  if (!q.note_id) {
    note = await api<Note>("/notes", { body: { ...q.body, client_id: q.client_id } });
    q.note_id = note.id;
    await put(q);
  }
  while (q.photos.length) {
    const form = new FormData();
    const b = q.photos[0];
    form.append("file", b, (b as File).name || `photo.${(b.type.split("/")[1] || "jpg").replace("jpeg", "jpg")}`);
    note = await api<Note>(`/notes/${q.note_id}/photos`, { form });
    q.photos = q.photos.slice(1);
    await put(q);
  }
  return note ?? await api<Note>(`/notes/${q.note_id}`).catch(() => ({ id: q.note_id }) as Note);
}

/** Send everything queued; returns how many notes reached the server. */
export async function syncOutbox(): Promise<number> {
  if (syncing || !items.length || (typeof navigator !== "undefined" && navigator.onLine === false)) return 0;
  syncing = true;
  let sent = 0;
  try {
    for (const q of [...items]) {
      try {
        await sendOne(q);
        await remove(q.client_id);
        sent++;
      } catch (e) {
        if (offlineError(e)) break;
        q.error = e instanceof Error ? e.message : String(e);
        await put(q);
      }
    }
  } finally {
    syncing = false;
    await load();
  }
  if (sent) window.dispatchEvent(new CustomEvent("ags:notes-synced", { detail: sent }));
  return sent;
}

/**
 * Create a note now if possible, otherwise queue it. Resolves with the saved note, or a local "pending" note.
 */
export async function submitNote(body: Record<string, unknown>, photos: Blob[]): Promise<{ note: Note; queued: boolean }> {
  const q: Queued = { client_id: newId(), body, photos: [...photos], created: new Date().toISOString() };
  try { await put(q); } catch { /* storage blocked: still try online */ }
  try {
    if (navigator.onLine === false) throw new ApiError(0, "offline", "You are offline");
    const note = await sendOne(q);
    await remove(q.client_id).catch(() => undefined);
    await load();
    return { note, queued: false };
  } catch (e) {
    if (!offlineError(e)) { await remove(q.client_id).catch(() => undefined); await load(); throw e; }
    await load();
    return { note: localNote(q), queued: true };
  }
}

export async function discardQueued(clientId: string) {
  await remove(clientId);
  await load();
}

function localNote(q: Queued): Note {
  const b = q.body as { lon: number; lat: number; field_id?: string | null; category?: string; subcategory?: string; text?: string; color?: string; severity?: number | null };
  return {
    id: `local:${q.client_id}`, client_id: q.client_id, field_id: b.field_id ?? null, lon: b.lon, lat: b.lat, color: b.color ?? "#E5484D",
    category: b.category ?? "other", subcategory: b.subcategory ?? "", text: b.text ?? "", photos: [], created_at: q.created, status: "open",
    severity: b.severity ?? null, pending: true, author_name: q.error ? `Not sent: ${q.error}` : "",
  };
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Notes still waiting on this device (optionally for one field). */
export function useOutbox(fieldId?: string): Note[] {
  const snap = useSyncExternalStore(subscribe, () => items);
  return useMemo(() => snap.filter((q) => !fieldId || q.body.field_id === fieldId).map(localNote), [snap, fieldId]);
}

// ---------------------------------------------------------------- notes cache (read offline)
const CACHE = "ags.notes.";
export function cacheNotes(key: string, notes: Note[]) {
  try { localStorage.setItem(CACHE + key, JSON.stringify(notes.slice(0, 300))); } catch { /* quota */ }
}
export function cachedNotes(key: string): Note[] | null {
  try { const v = localStorage.getItem(CACHE + key); return v ? (JSON.parse(v) as Note[]) : null; } catch { return null; }
}

if (typeof window !== "undefined" && typeof indexedDB !== "undefined") {
  void load().then(() => syncOutbox());
  window.addEventListener("online", () => { void syncOutbox(); });
  setInterval(() => { if (items.length) void syncOutbox(); }, 30_000);
}

/** crypto.randomUUID exists only on https / localhost; the phone app opens the system over the local network (http) */
function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
