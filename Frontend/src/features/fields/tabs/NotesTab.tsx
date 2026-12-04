import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { askConfirm } from "@/design-system/confirm";
import {
  Bug, Camera, CheckCircle2, CloudDownload, CloudOff, Crosshair, Droplets, ExternalLink, FlaskConical, Leaf, LocateFixed, MapPin, MoreHorizontal,
  Navigation, Plus, RefreshCw, RotateCcw, Sprout, StickyNote, Trash2, TriangleAlert, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Modal, Spinner, useToast } from "@/design-system/components";
import { api, imageUrl, releaseImageUrl, type FieldT, type Note } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { ALL_BASEMAPS, currentBasemapId, resolveBasemapTiles } from "@/gis/basemaps";
import { bearingDeg, cardinal, currentPosition, distanceM, fmtDistance, requestCompass, saveAreaOffline, useCompass, useGeolocation } from "@/lib/nav";
import { cachedNotes, cacheNotes, discardQueued, submitNote, syncOutbox, useOutbox } from "@/lib/outbox";
import { useWorkspace } from "../workspace";
import { scrollInside } from "@/lib/scrollInside";

/** OneSoil-style note types: each has its own colour and icon. */
const NOTE_TYPES: { id: string; label: string; color: string; icon: ReactNode }[] = [
  { id: "pest", label: "Pests", color: "#E5484D", icon: <Bug size={15} /> },
  { id: "disease", label: "Disease", color: "#A855F7", icon: <Leaf size={15} /> },
  { id: "weed", label: "Weeds", color: "#167046", icon: <Sprout size={15} /> },
  { id: "water", label: "Water / irrigation", color: "#3B82F6", icon: <Droplets size={15} /> },
  { id: "nutrient", label: "Nutrients", color: "#F5A524", icon: <FlaskConical size={15} /> },
  { id: "damage", label: "Damage", color: "#F97316", icon: <TriangleAlert size={15} /> },
  { id: "other", label: "Other", color: "#64748B", icon: <StickyNote size={15} /> },
];
const typeOf = (id: string) => NOTE_TYPES.find((t) => t.id === id) ?? NOTE_TYPES[NOTE_TYPES.length - 1];
const SEVERITY = ["", "Low", "Medium", "High"];

function Photo({ path, onOpen }: { path: string; onOpen?: (src: string) => void }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let held = false;
    imageUrl(path).then((x) => { held = true; setSrc(x); }).catch(() => {});
    return () => { if (held) releaseImageUrl(path); };
  }, [path]);
  return src
    ? <button type="button" className="nt-photo" onClick={() => onOpen?.(src)}><img src={src} alt="Note photo" /></button>
    : <span className="nt-photo skeleton" />;
}

type Filter = "open" | "resolved" | "all";

export function NotesTab({ field }: { field: FieldT }) {
  const { can } = useAuth();
  const toast = useToast();
  const { setLayers, zoomTo } = useWorkspace();
  const notes = useApi<Note[]>(`/notes?field_id=${field.id}`);
  const pending = useOutbox(field.id);
  const [filter, setFilter] = useState<Filter>("open");
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ at: [number, number] | null; acc?: number; gps?: boolean } | null>(null);
  const [navTo, setNavTo] = useState<Note | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
    const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const canWrite = can("notes:write");
  // GPS: distances in the list, instant "at my location", live while navigating
  const geo = useGeolocation(true);
  const listRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(() => { try { return localStorage.getItem(`ags.offline.${field.id}`); } catch { return null; } });
  const saveOffline = async () => {
    const preset = ALL_BASEMAPS.find((b) => b.id === currentBasemapId()) ?? ALL_BASEMAPS[0];
    const tiles = resolveBasemapTiles(preset).tiles;
    if (!tiles.length) { toast("This basemap can't be saved offline — pick Esri imagery", true); return; }
    setSaving({ done: 0, total: 1 });
    try {
      cacheNotes(field.id, notes.data ?? []);
      const n = await saveAreaOffline(field.bbox, tiles, (done, total) => setSaving({ done, total }));
      const when = new Date().toISOString();
      try { localStorage.setItem(`ags.offline.${field.id}`, when); } catch { /* quota */ }
      setSavedAt(when);
      toast(`Saved for offline use (${n} map tiles + notes)`);
    } finally { setSaving(null); }
  };

  // offline: keep the last list for this field, show it when the server can't be reached
  useEffect(() => { if (notes.data) cacheNotes(field.id, notes.data); }, [notes.data, field.id]);
  const offlineList = useMemo(() => (notes.error ? cachedNotes(field.id) : null), [notes.error, field.id]);
  const reload = notes.reload;
  useEffect(() => {
    const on = () => { setOnline(true); reload(); };
    const off = () => setOnline(false);
    const synced = () => reload();
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("ags:notes-synced", synced);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); window.removeEventListener("ags:notes-synced", synced); };
  }, [reload]);

  const all = useMemo(() => [...pending, ...(notes.data ?? offlineList ?? [])], [pending, notes.data, offlineList]);
  const counts = { open: all.filter((n) => n.status !== "resolved").length, resolved: all.filter((n) => n.status === "resolved").length };
  const shown = all.filter((n) => filter === "all" || (filter === "resolved" ? n.status === "resolved" : n.status !== "resolved"));

  const me: [number, number] | null = geo.fix ? [geo.fix.lon, geo.fix.lat] : null;

  // map: pins (all notes of the field, the selected one highlighted), click → select
  useEffect(() => {
    setLayers({
      notes: { type: "FeatureCollection", features: all.map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] },
        properties: { id: n.id, color: typeOf(n.category).color, status: n.status, pending: Boolean(n.pending), selected: n.id === sel || n.id === navTo?.id } })) },
      onNoteClick: (id: string) => { setSel(id); const n = all.find((x) => x.id === id); if (n && filter !== "all" && (n.status === "resolved") !== (filter === "resolved")) setFilter("all"); },
    });
  }, [all, sel, navTo?.id, filter, setLayers]);
  useEffect(() => () => setLayers({ notes: null, onNoteClick: null, nav: null }), [setLayers]);
  useEffect(() => {
    setLayers({ nav: navTo ? { me: geo.fix ? [geo.fix.lon, geo.fix.lat, geo.fix.acc] : null, target: [navTo.lon, navTo.lat], follow: true } : null });
  }, [navTo, geo.fix, setLayers]);
  useEffect(() => {
    if (!sel) return;
    scrollInside(listRef.current?.querySelector(`[data-note="${CSS.escape(sel)}"]`), { smooth: true });
  }, [sel]);

  const focus = (n: Note) => {
    setSel(n.id);
    const d = 0.0012;
    zoomTo([n.lon - d, n.lat - d, n.lon + d, n.lat + d]);
  };

  const setStatus = async (n: Note, status: "open" | "resolved") => {
    setMenu(null);
    try { await api(`/notes/${n.id}`, { method: "PATCH", body: { status } }); notes.reload(); toast(status === "resolved" ? "Note resolved" : "Note reopened"); }
    catch (e) { toast(errorMessage(e), true); }
  };
  const del = async (n: Note) => {
    setMenu(null);
    if (n.pending) { await discardQueued(n.client_id!); return; }
    if (!(await askConfirm("Delete this note and its photos?"))) return;
    try { await api(`/notes/${n.id}`, { method: "DELETE" }); if (navTo?.id === n.id) setNavTo(null); notes.reload(); }
    catch (e) { toast(errorMessage(e), true); }
  };
  // Both ways open the form at once, with its own small map: "At my location" fills in the GPS spot when the phone
  // has one (a fresh fix from the live watch is instant); "Pin on the map" waits for a tap on that map.
  const addHere = () => {
    setAddOpen(false);
    const fresh = geo.fix && Date.now() - geo.fix.ts < 15_000 ? geo.fix : null;
    setDraft(fresh ? { at: [fresh.lon, fresh.lat], acc: fresh.acc } : { at: null, gps: true });
  };
  const addOnMap = () => { setAddOpen(false); setDraft({ at: null }); };

  if (notes.loading && !offlineList) return <Spinner />;
  return (
    <div className="nt">
      {(!online || notes.error) && (
        <div className="nt-offline"><CloudOff size={15} /><span>{offlineList ? "Offline — showing the notes saved on this device." : "Can't reach the server."} New notes are sent automatically when you're back online.</span></div>
      )}
      {pending.length > 0 && (
        <div className="nt-pending">
          <span><b>{pending.length}</b> note{pending.length > 1 ? "s" : ""} waiting to sync</span>
          <button type="button" onClick={() => void syncOutbox().then((k) => { if (k) toast(`${k} note${k > 1 ? "s" : ""} sent`); })}><RefreshCw size={13} /> Sync now</button>
        </div>
      )}

      {navTo && <Navigator note={navTo} me={geo.fix} error={geo.error} onStop={() => setNavTo(null)} />}

      <div className="nt-head">
        <div className="nt-seg" role="tablist" aria-label="Note status">
          {(["open", "resolved", "all"] as Filter[]).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}>
              {f === "open" ? "Open" : f === "resolved" ? "Resolved" : "All"}{f !== "all" && <span className="num">{counts[f]}</span>}
            </button>
          ))}
        </div>
        {canWrite && (
          <div className="nt-add">
            <button type="button" className="nt-add-btn" aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen((o) => !o)}>
              <Plus size={15} /> Add note
            </button>
            {addOpen && (
              <div className="nt-menu" role="menu" onMouseLeave={() => setAddOpen(false)}>
                <button type="button" role="menuitem" onClick={addHere}><LocateFixed size={15} /><span><b>At my location</b><small>Uses the phone's GPS</small></span></button>
                <button type="button" role="menuitem" onClick={addOnMap}><MapPin size={15} /><span><b>Pin on the map</b><small>Tap the spot on the map</small></span></button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="nt-list" ref={listRef}>
        {!shown.length && (
          <div className="nt-empty">
            <StickyNote size={26} />
            <b>{filter === "resolved" ? "No resolved notes" : "No open notes"}</b>
            <p>Pin what you see in the field — pests, disease, weeds, irrigation problems — with photos. Works without internet; notes sync later.</p>
          </div>
        )}
        {shown.map((n) => {
          const t = typeOf(n.category);
          const dist = me ? distanceM(me, [n.lon, n.lat]) : null;
          return (
            <article key={n.id} data-note={n.id} className={`nt-card ${sel === n.id ? "is-sel" : ""} ${n.status === "resolved" ? "is-done" : ""}`} onClick={() => focus(n)}>
              <span className="nt-ic" style={{ background: n.status === "resolved" ? "transparent" : t.color, color: n.status === "resolved" ? t.color : "#fff", borderColor: t.color }}>{t.icon}</span>
              <div className="nt-body">
                <div className="nt-title">
                  <b>{n.subcategory || t.label}</b>
                  {!!n.severity && <span className={`nt-sev nt-sev--${n.severity}`}>{SEVERITY[n.severity]}</span>}
                  {n.pending && <span className="nt-sync"><CloudOff size={11} /> Not synced</span>}
                  {n.status === "resolved" && <span className="nt-done"><CheckCircle2 size={12} /> Resolved</span>}
                </div>
                {n.text && <p className="nt-text">{n.text}</p>}
                {n.photos.length > 0 && <div className="nt-photos" onClick={(e) => e.stopPropagation()}>{n.photos.map((p) => <Photo key={p} path={p} onOpen={setViewer} />)}</div>}
                <div className="nt-meta num">
                  <span>{date(n.observed_at ?? n.created_at)}</span>
                  {n.author_name && <span>{n.author_name}</span>}
                  {dist != null && <span className="nt-dist"><Navigation size={11} /> {fmtDistance(dist)}</span>}
                </div>
              </div>
              <div className="nt-actions" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="nt-go" title="Navigate to this note" aria-label="Navigate to this note" onClick={() => { void requestCompass(); setNavTo(n); setSel(n.id); }}><Navigation size={15} /></button>
                {canWrite && (
                  <div className="nt-more">
                    <button type="button" aria-label="More actions" aria-expanded={menu === n.id} onClick={() => setMenu(menu === n.id ? null : n.id)}><MoreHorizontal size={16} /></button>
                    {menu === n.id && (
                      <div className="nt-menu nt-menu--right" role="menu" onMouseLeave={() => setMenu(null)}>
                        {!n.pending && (n.status === "resolved"
                          ? <button type="button" role="menuitem" onClick={() => setStatus(n, "open")}><RotateCcw size={15} /> Reopen</button>
                          : <button type="button" role="menuitem" onClick={() => setStatus(n, "resolved")}><CheckCircle2 size={15} /> Mark resolved</button>)}
                        <a role="menuitem" href={`https://www.google.com/maps/dir/?api=1&destination=${n.lat},${n.lon}`} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open in Google Maps</a>
                        <button type="button" role="menuitem" className="is-danger" onClick={() => del(n)}><Trash2 size={15} /> {n.pending ? "Discard" : "Delete"}</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <button type="button" className="nt-offsave" onClick={saveOffline} disabled={!!saving}>
        <CloudDownload size={15} />
        <span>{saving ? `Saving map for offline… ${Math.round((saving.done / Math.max(saving.total, 1)) * 100)}%`
          : savedAt ? `Available offline · saved ${date(savedAt)}` : "Save this field for offline use"}</span>
      </button>

      {draft && (
        <NoteModal field={field} at={draft.at} acc={draft.acc} gps={draft.gps} live={geo.fix} liveErr={geo.error} onClose={() => setDraft(null)} onMove={(at, acc) => setDraft({ at, acc })}
          onSaved={(n, queued) => {
            setDraft(null);
            setSel(n.id);
            setFilter("open");
            if (queued) toast("Saved on this device — it will be sent when you're online");
            else notes.reload();
          }} />
      )}
      {viewer && (
        <div className="nt-viewer" role="dialog" aria-label="Photo" onClick={() => setViewer(null)}>
          <button type="button" aria-label="Close"><X size={20} /></button>
          <img src={viewer} alt="Note photo" />
        </div>
      )}
    </div>
  );
}

/** Walk to a note: distance, direction arrow (compass on phones), accuracy, arrival. */
function Navigator({ note, me, error, onStop }: { note: Note; me: ReturnType<typeof useGeolocation>["fix"]; error: string | null; onStop: () => void }) {
  const compass = useCompass(true);
  const t = typeOf(note.category);
  const target: [number, number] = [note.lon, note.lat];
  const dist = me ? distanceM([me.lon, me.lat], target) : null;
  const brg = me ? bearingDeg([me.lon, me.lat], target) : null;
  const heading = compass ?? me?.heading ?? null;
  const arrow = brg == null ? 0 : heading == null ? brg : brg - heading;
  const arrived = dist != null && dist <= Math.max(8, Math.min(me?.acc ?? 8, 25));
  return (
    <div className={`nt-nav ${arrived ? "is-here" : ""}`} role="status" aria-live="polite">
      <div className="nt-nav-dial" aria-hidden>
        {arrived ? <CheckCircle2 size={30} /> : <Navigation size={30} style={{ transform: `rotate(${arrow}deg)` }} className={me ? "" : "is-wait"} />}
      </div>
      <div className="nt-nav-txt">
        <small>Navigating to <b style={{ color: t.color }}>{note.subcategory || t.label}</b></small>
        {arrived ? <strong>You're here</strong>
          : dist != null ? <strong className="num">{fmtDistance(dist)} <span>{cardinal(brg!)}{heading == null ? ` · ${Math.round(brg!)}°` : ""}</span></strong>
          : <strong className="nt-nav-wait">{error ?? "Finding your location…"}</strong>}
        {me && <small className="num">GPS ±{Math.round(me.acc)} m{heading == null ? " · arrow points from north" : ""}</small>}
      </div>
      <div className="nt-nav-act">
        <a href={`https://www.google.com/maps/dir/?api=1&destination=${note.lat},${note.lon}&travelmode=walking`} target="_blank" rel="noreferrer" aria-label="Open in Google Maps" title="Open in Google Maps"><ExternalLink size={15} /></a>
        <button type="button" onClick={onStop} aria-label="Stop navigation" title="Stop"><X size={16} /></button>
      </div>
    </div>
  );
}

function NoteModal({ field, at, acc, gps, live, liveErr, onClose, onMove, onSaved }: {
  field: FieldT; at: [number, number] | null; acc?: number; gps?: boolean; live?: { lon: number; lat: number; acc: number; ts: number } | null; liveErr?: string | null; onClose: () => void; onMove: (at: [number, number], acc?: number) => void; onSaved: (n: Note, queued: boolean) => void;
}) {
  const toast = useToast();
  const [category, setCategory] = useState("pest");
  const [sub, setSub] = useState("");
  const [severity, setSeverity] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const t = typeOf(category);

  const [gpsErr, setGpsErr] = useState<string | null>(null);
  const useGps = async () => {
    if (live && Date.now() - live.ts < 30_000) { onMove([live.lon, live.lat], live.acc); setGpsErr(null); return; }
    setLocating(true);
    setGpsErr(null);
    try { const f = await currentPosition(); onMove([f.lon, f.lat], f.acc); }
    catch (e) { setGpsErr(errorMessage(e)); }
    finally { setLocating(false); }
  };
  // "At my location": ask the GPS as soon as the form opens; the map stays usable meanwhile
  // "At my location": the page already follows the GPS, so its next fix places the note; a phone or computer
  // without location gets a message after a few seconds and the map stays there to tap
  const [waiting, setWaiting] = useState(!!gps);
  useEffect(() => {
    if (!waiting || !live) return;
    onMove([live.lon, live.lat], live.acc);
    setWaiting(false);
  }, [waiting, live]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!waiting) return;
    if (liveErr) { setWaiting(false); setGpsErr(`${liveErr}. Tap the map where you are instead.`); return; }
    const t = window.setTimeout(() => { setWaiting(false); setGpsErr("No location from this device yet. Tap the map where you are."); }, 12_000);
    return () => window.clearTimeout(t);
  }, [waiting, liveErr]);
  const save = async () => {
    if (!at) { setGpsErr("Tap the map to place the note first"); return; }
    setBusy(true);
    try {
      const { note, queued } = await submitNote({ field_id: field.id, lon: at[0], lat: at[1], color: t.color, category, subcategory: sub.trim(), text: text.trim(),
        severity, observed_at: new Date().toISOString() }, files);
      onSaved(note, queued);
    } catch (e) { toast(errorMessage(e), true); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="New note" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!at} onClick={save}>Save note</Button></>}>
      <div className="nm">
        <div className="nm-map">
          <FieldScenePreview field={field} label="" overlayUrl={null} corners={null} pin={at} onMapClick={(l) => { onMove(l); setGpsErr(null); setWaiting(false); }} />
          <p className="nm-map-hint" aria-live="polite">
            {locating || waiting ? <><span className="spinner" /> Finding your location… or tap the map</> : at ? "Tap the map to move the note" : "Tap the map where you saw it"}
          </p>
        </div>
        <div className="nm-types" role="radiogroup" aria-label="Note type">
          {NOTE_TYPES.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={category === x.id} onClick={() => setCategory(x.id)} style={{ ["--c" as string]: x.color }}>
              <span className="nm-ic">{x.icon}</span>{x.label}
            </button>
          ))}
        </div>
        <input className="input" value={sub} onChange={(e) => setSub(e.target.value)} placeholder={category === "pest" ? "What exactly? e.g. Aphids, Red palm weevil" : "Short title (optional)"} maxLength={120} />
        <div className="nm-sev" role="radiogroup" aria-label="Severity">
          <span>Severity</span>
          {[1, 2, 3].map((v) => (
            <button key={v} type="button" role="radio" aria-checked={severity === v} className={`nt-sev--${v}`} onClick={() => setSeverity(severity === v ? null : v)}>{SEVERITY[v]}</button>
          ))}
        </div>
        <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder="What did you see? Extent, stage, what to do next…" rows={3} maxLength={5000} />
        <div className="nm-photos">
          {previews.map((u, i) => (
            <span key={u} className="nm-thumb"><img src={u} alt="" /><button type="button" aria-label="Remove photo" onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={12} /></button></span>
          ))}
          {files.length < 10 && (
            <label className="nm-addph"><Camera size={18} /><span>Photo</span>
              <input type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { setFiles([...files, ...(e.target.files ?? [])].slice(0, 10)); e.target.value = ""; }} />
            </label>
          )}
        </div>
        {gpsErr && <p className="nm-err" role="alert">{gpsErr}</p>}
        <div className="nm-loc">
          <Crosshair size={14} />
          <span className="num">{at ? `${at[1].toFixed(6)}, ${at[0].toFixed(6)}${acc ? ` · ±${Math.round(acc)} m` : ""}` : "No spot yet"}</span>
          <button type="button" onClick={useGps} disabled={locating}>{locating ? <span className="spinner" /> : <LocateFixed size={13} />} Use my location</button>
        </div>
      </div>
    </Modal>
  );
}
