import { Bell, CalendarClock, CheckCheck, FileDown, MapPin, RadioTower, MailWarning, ClipboardCheck, CloudRain, Droplets, Flame, Fuel, ImageIcon, MapPinOff, Moon, RefreshCw, Settings2, Snowflake, Timer, TrendingDown, Waves, Wind, WifiOff, X, Activity } from "lucide-react";
import { useNavigate } from "react-router-dom";
import "./alerts.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Modal, useToast } from "@/design-system/components";
import { api, download } from "@/lib/api";
import { currentLang } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { focusLocation } from "@/features/assistant/mapLink";
import { errorMessage } from "@/lib/hooks";

export type AlertT = {
  id: string; field_id: string | null; field_name: string; location_id?: string | null; bbox?: [number, number, number, number] | null; kind: string; severity: "info" | "warning" | "critical"; title: string; body: string;
  data: Record<string, unknown>; created_at: string; read: boolean;
};
type AlertList = { items: AlertT[]; unread: number; last_scan: string | null; last_result: Record<string, number> | null };
type Prefs = Record<string, boolean | number>;

const KIND: Record<string, { icon: ReactNode; label: string }> = {
  new_image: { icon: <ImageIcon size={15} />, label: "New clear satellite image" },
  vegetation_drop: { icon: <TrendingDown size={15} />, label: "Vegetation dropped" },
  insight: { icon: <Activity size={15} />, label: "Index trend findings" },
  moisture_drop: { icon: <Droplets size={15} />, label: "Canopy moisture dropped" },
  irrigation: { icon: <Waves size={15} />, label: "Irrigation needed (soil water)" },
  heat: { icon: <Flame size={15} />, label: "Extreme heat" },
  frost: { icon: <Snowflake size={15} />, label: "Frost" },
  wind: { icon: <Wind size={15} />, label: "Strong wind" },
  rain: { icon: <CloudRain size={15} />, label: "Heavy rain" },
  sensor_silent: { icon: <RadioTower size={15} />, label: "A field sensor stopped reporting" },
  operation_overdue: { icon: <CalendarClock size={15} />, label: "Planned work is late" },
  fleet_geofence: { icon: <MapPinOff size={15} />, label: "Machine left the farm" },
  fleet_idle: { icon: <Timer size={15} />, label: "Machine idling with the engine on" },
  fleet_fuel: { icon: <Fuel size={15} />, label: "Low fuel" },
  fleet_offline: { icon: <WifiOff size={15} />, label: "Machine stopped reporting while working" },
  fleet_after_hours: { icon: <Moon size={15} />, label: "Machine used outside working hours" },
  fleet_work: { icon: <ClipboardCheck size={15} />, label: "Machine finished work in a field (record as operation)" },
};

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Bell in the top bar: unread count, alert list, "check now", alert settings. */
/** opens the notifications from anywhere (e.g. the phone "More" sheet) */
export const openAlerts = () => window.dispatchEvent(new Event("ags:alerts-open"));

/**
 * Notifications: field and machine alerts, plus account reminders pinned on top (e-mail verification) —
 * nothing of this kind takes space on the pages themselves.
 *   variant "top"  the bell in the workspace top bar
 *   variant "rail" an item in the side rail (every other page); its panel opens beside the rail
 */
export function AlertsBell({ onOpenField, variant = "top", label }: { onOpenField: (id: string) => void; variant?: "top" | "rail"; label?: string }) {
  const { can, org, me } = useAuth();
  const unverified = !!me && !me.user.email_verified_at;
  const [verify, setVerify] = useState<"" | "busy" | "sent">("");
  const resend = async () => {
    setVerify("busy");
    try { await api("/auth/verify/request", { method: "POST" }); setVerify("sent"); } catch (e) { setVerify(""); toast(errorMessage(e), true); }
  };
  const toast = useToast();
  const [data, setData] = useState<AlertList | null>(null);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [scanning, setScanning] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();

  const load = useCallback(async () => {
    try { setData(await api<AlertList>("/alerts?limit=60")); } catch { /* offline: keep the last list */ }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 120_000);
    return () => clearInterval(t);
  }, [load, org?.org_id]);
  useEffect(() => {
    if (variant !== "rail") return;
    const o = () => setOpen(true);
    window.addEventListener("ags:alerts-open", o);
    return () => window.removeEventListener("ags:alerts-open", o);
  }, [variant]);
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { const t = e.target as Node; if (ref.current && !ref.current.contains(t) && !popRef.current?.contains(t)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const openAlert = async (a: AlertT) => {
    if (!a.read) {
      setData((d) => d && { ...d, unread: Math.max(0, d.unread - 1), items: d.items.map((x) => (x.id === a.id ? { ...x, read: true } : x)) });
      void api(`/alerts/${a.id}/read`, { method: "POST" }).catch(() => undefined);
    }
    if (typeof a.data.session_id === "string") { setOpen(false); nav("/fleet?work=1"); return; } // finished work → record it as an operation
    if (typeof a.data.asset_id === "string") { setOpen(false); nav(`/fleet/${a.data.asset_id}`); return; } // fleet alerts open the machine live
    const fid = a.field_id ?? (Array.isArray(a.data.field_ids) ? (a.data.field_ids as string[])[0] : null);
    if (fid) { setOpen(false); onOpenField(fid); }
  };
  const readAll = async () => {
    try { await api("/alerts/read-all", { method: "POST" }); void load(); } catch (e) { toast(errorMessage(e), true); }
  };
  const scan = async () => {
    setScanning(true);
    try {
      const before = data?.last_scan ?? null;
      const r = await api<{ started: boolean; reason?: string }>("/alerts/scan", { method: "POST" });
      if (!r.started) { toast(r.reason ?? "Already checked"); return; }
      // the check runs on the server: wait until it reports a newer "last check" (max ~2 min)
      for (let i = 0; i < 40; i++) {
        await new Promise((res) => setTimeout(res, 3000));
        const d = await api<AlertList>("/alerts?limit=60").catch(() => null);
        if (d && d.last_scan !== before) {
          setData(d);
          const n = d.last_result?.alerts ?? 0;
          toast(n ? `${n} new alert${n > 1 ? "s" : ""}` : "Checked — nothing new");
          return;
        }
      }
      toast("Still checking — results will appear here shortly");
    } catch (e) { toast(errorMessage(e), true); } finally { setScanning(false); }
  };

  const unread = data?.unread ?? 0;
  const badge = unread + (unverified ? 1 : 0);
  const items = data?.items ?? [];
  const today = new Date().toDateString();
  // the rail panel lives in <body>: the rail itself is hidden on phones, its panel is not
  const wrap = (el: ReactNode) => (variant === "rail" ? createPortal(el, document.body) : el);
  const groups: [string, AlertT[]][] = [
    ["Today", items.filter((a) => new Date(a.created_at).toDateString() === today)],
    ["Earlier", items.filter((a) => new Date(a.created_at).toDateString() !== today)],
  ];
  return (
    <div className="al" ref={ref}>
      {variant === "rail" ? (
        <button type="button" className={`rail-item al-rail ${open ? "active" : ""}`} aria-label={`Notifications${badge ? `, ${badge} unread` : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="al-rail-ico"><Bell size={22} strokeWidth={1.75} aria-hidden />{badge > 0 && <span className="al-count num">{badge > 99 ? "99+" : badge}</span>}</span>
          <span className="rail-label">{label ?? "Alerts"}</span>
          {badge > 0 && <span className="al-count al-count--end num" aria-hidden>{badge > 99 ? "99+" : badge}</span>}
        </button>
      ) : (
        <button type="button" className="al-bell" aria-label={`Alerts${badge ? `, ${badge} unread` : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Bell size={17} />
          {badge > 0 && <span className="al-count num">{badge > 99 ? "99+" : badge}</span>}
        </button>
      )}
      {open && wrap(
        <div className={`al-pop ${variant === "rail" ? "al-pop--rail" : ""}`} role="dialog" aria-label="Alerts" ref={popRef}>
          <div className="al-head">
            <b>Alerts</b>
            <span className="grow" />
            {can("analysis:run") && <button type="button" title="Check now" aria-label="Check now" onClick={scan} disabled={scanning}><RefreshCw size={15} className={scanning ? "spin" : ""} /></button>}
            {unread > 0 && <button type="button" title="Mark all as read" aria-label="Mark all as read" onClick={readAll}><CheckCheck size={16} /></button>}
            <button type="button" title="Alert settings" aria-label="Alert settings" onClick={() => { setSettings(true); setOpen(false); }}><Settings2 size={15} /></button>
            <button type="button" className="al-x" aria-label="Close" onClick={() => setOpen(false)}><X size={16} /></button>
          </div>
          <div className="al-list">
            {unverified && (
              <div className="al-item al-item--warning al-pin is-unread" role="group" aria-label="Account">
                <span className="al-ic al-ic--verify"><MailWarning size={15} /></span>
                <span className="al-txt">
                  <b>Verify your e-mail address</b>
                  <span>{verify === "sent" ? "A new link is on its way." : "Open the link we sent to your e-mail to secure your account and receive reports."}</span>
                  <small data-no-i18n>{me!.user.email}</small>
                  {verify !== "sent" && <span className="al-pin-act"><Button size="sm" loading={verify === "busy"} onClick={() => void resend()}>Resend link</Button></span>}
                </span>
                <i className="al-dot" aria-hidden />
              </div>
            )}
            {!items.length && !unverified && (
              <div className="al-empty">
                <Bell size={24} />
                <b>No alerts yet</b>
                <p>AgroSyntra checks every field for new Sentinel-2 images and weather risks every few hours. You'll see new clear images, drops in vegetation or moisture, heat, frost, wind, heavy rain and machine alerts here.</p>
              </div>
            )}
            {groups.map(([label, list]) => list.length > 0 && (
              <div key={label}>
                <p className="al-group">{label}</p>
                {list.map((a) => (
                  <div key={a.id} className="al-row">
                  <button type="button" className={`al-item al-item--${a.severity} ${a.read ? "" : "is-unread"}`} onClick={() => openAlert(a)}>
                    <span className={`al-ic al-ic--${a.kind}`}>{KIND[a.kind]?.icon ?? <Bell size={15} />}</span>
                    <span className="al-txt">
                      <b>{a.title}</b>
                      <span>{a.body}</span>
                      <small>{a.location_id && <span className="al-loc" dir="ltr">{a.location_id}</span>}{a.field_name && `${a.field_name} · `}{ago(a.created_at)}</small>
                    </span>
                    {!a.read && <i className="al-dot" aria-hidden />}
                  </button>
                  {a.field_id && a.bbox && a.location_id && (
                    <button type="button" className="al-sheet" onClick={() => {
                      setOpen(false);
                      if (!focusLocation({ location_id: a.location_id!, field_id: a.field_id!, name: a.field_name, bbox: a.bbox! })) onOpenField(a.field_id!);
                    }}>
                      <MapPin size={14} /> Show on map
                    </button>
                  )}
                  {(a.kind === "vegetation_drop" || a.kind === "moisture_drop") && (
                    <button type="button" className="al-sheet" onClick={() => void download(`/alerts/${a.id}/scouting?lang=${currentLang() === "ar" ? "ar" : "en"}`, `scouting-${a.field_name || "field"}.pdf`).catch((e) => toast(errorMessage(e), true))}>
                      <FileDown size={14} /> Scouting sheet{Array.isArray(a.data.points) && a.data.points.length ? ` · ${a.data.points.length}` : ""}
                    </button>
                  )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {data?.last_scan && <p className="al-foot">Last check {ago(data.last_scan)}{data.last_result?.fields != null ? ` · ${data.last_result.fields} fields` : ""}</p>}
        </div>
      )}
      {settings && <AlertSettings onClose={() => { setSettings(false); void load(); }} />}
    </div>
  );
}

function AlertSettings({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [p, setP] = useState<Prefs | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Prefs>("/alerts/settings").then(setP).catch((e) => toast(errorMessage(e), true)); }, [toast]);
  const save = async () => {
    if (!p) return;
    setBusy(true);
    try { await api("/alerts/settings", { method: "PUT", body: p }); toast("Alert settings saved"); onClose(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const num = (k: string, label: string, unit: string, step: number) => (
    <label className="als-num"><span>{label}</span>
      <span className="als-in"><input className="input num" type="number" step={step} value={Number(p?.[k] ?? 0)} onChange={(e) => setP({ ...p!, [k]: Number(e.target.value) })} /><em>{unit}</em></span>
    </label>
  );
  return (
    <Modal title="Alert settings" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save</Button></>}>
      {!p ? <span className="spinner" /> : (
        <div className="als">
          <p className="als-h">Notify me about</p>
          {Object.entries(KIND).map(([k, v]) => (
            <label key={k} className="als-row">
              <span className={`al-ic al-ic--${k}`}>{v.icon}</span>
              <span className="grow">{v.label}</span>
              <input type="checkbox" className="als-sw" checked={Boolean(p[k])} onChange={(e) => setP({ ...p, [k]: e.target.checked })} />
            </label>
          ))}
          <p className="als-h">Thresholds</p>
          <div className="als-grid">
            {num("drop_ndvi", "Vegetation drop (NDVI)", "", 0.01)}
            {num("drop_area_pct", "…on at least", "% of field", 1)}
            {num("heat_c", "Heat from", "°C", 1)}
            {num("frost_c", "Frost below", "°C", 1)}
            {num("wind_kmh", "Wind from", "km/h", 5)}
            {num("rain_mm", "Rain from", "mm/day", 1)}
            {num("fleet_geofence_m", "Farm boundary margin", "m", 50)}
            {num("fleet_idle_min", "Idle alert after", "min", 5)}
            {num("fleet_fuel_pct", "Low fuel below", "%", 5)}
          </div>
          <a className="als-row als-email als-link" href={`${import.meta.env.BASE_URL}settings`}>
            <span className="grow"><b>WhatsApp and daily weather brief</b></span>
            <span aria-hidden>›</span>
          </a>
          <label className="als-row als-email">
            <span className="grow"><b>E-mail me</b></span>
            <input type="checkbox" className="als-sw" checked={Boolean(p.email)} onChange={(e) => setP({ ...p, email: e.target.checked })} />
          </label>
        </div>
      )}
    </Modal>
  );
}
