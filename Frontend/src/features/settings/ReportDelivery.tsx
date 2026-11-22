import { CalendarClock, Copy, Link2, Mail, MessageCircle, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field, Input, Modal, Segmented, Switch, useToast } from "@/design-system/components";
import { api, type FieldT, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import "./delivery.css";

export type Schedule = {
  id: string; name: string; kind: "season" | "field" | "brief" | "month"; field_ids: string[]; season_id: string | null; format: Fmt; lang: "en" | "ar";
  frequency: "weekly" | "monthly"; weekday: number; day_of_month: number; hour: number; recipients: string[]; prices: Record<string, number>;
  enabled: boolean; next_run_at: string | null; last_sent_at: string | null; last_status: "sent" | "failed" | null; last_error: string | null;
};
type Share = { id: string; title: string; kind: string; url: string; format: Fmt; lang: string; expires_at: string; opens: number; last_opened_at: string | null };
type Overview = { email_configured: boolean; timezone: string; schedules: Schedule[]; shares: Share[] };
type Fmt = "pdf" | "docx" | "xlsx";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAYS_AR = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
/** Sentences built from values are written in both languages here (the page translator only knows fixed strings). */
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const FMT_LABEL: Record<Fmt, string> = { pdf: "PDF", docx: "Word", xlsx: "Excel" };
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(currentLang() === "ar" ? "ar-AE" : "en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");

function describe(s: Schedule) {
  const n = s.field_ids.length;
  const what = s.kind === "season" ? L("Season report", "تقرير الموسم") : s.kind === "month" ? L("Farm month", "شهر المزرعة")
    : s.kind === "brief" ? (n ? L(`Weekly field brief · ${n} fields`, `الموجز الأسبوعي · ${n} حقول`) : L("Weekly field brief · all fields", "الموجز الأسبوعي · كل الحقول"))
    : n ? L(`Field report · ${n} fields`, `تقرير الحقول · ${n} حقول`) : L("Field report · all fields", "تقرير الحقول · كل الحقول");
  const freq = s.frequency === "weekly" ? L(`Every ${DAYS[s.weekday]}`, `كل ${DAYS_AR[s.weekday]}`) : L(`Monthly on day ${s.day_of_month}`, `شهرياً يوم ${s.day_of_month}`);
  return `${what} · ${FMT_LABEL[s.format]} · ${s.lang === "ar" ? "العربية" : "English"} · ${freq} ${hh(s.hour)}`;
}

/** Settings → Report delivery: e-mail schedules and the share links that are still open. */
/** `bare`: inside the Settings panel, which already carries the title — only the action stays, on the end side. */
export function ReportDelivery({ bare = false }: { bare?: boolean } = {}) {
  const { can, me } = useAuth();
  const toast = useToast();
  const ov = useApi<Overview>("/reports/delivery");
  const [edit, setEdit] = useState<Schedule | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const may = can("reports:create");

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) toast(ok); ov.reload(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const sendNow = (s: Schedule) => act(`send${s.id}`, async () => {
    const r = await api<{ status: string; error: string | null }>(`/reports/schedules/${s.id}/send`, { method: "POST", signal: AbortSignal.timeout(180_000) });
    if (r.status !== "sent") throw new Error(r.error ?? "Not sent");
    toast(L(`Sent to ${s.recipients.length} recipient(s)`, `أُرسل إلى ${s.recipients.length} مستلم`));
  });
  const toggle = (s: Schedule, enabled: boolean) => act(`tg${s.id}`, () => api(`/reports/schedules/${s.id}`, { method: "PUT", body: { ...s, enabled } }));

  return (
    <div className={bare ? "col gap-4 rd rd--bare" : "card col gap-4 rd"}>
      <div className={bare ? "rd-bar" : "card-head row between"}>
        {bare ? <span className="rd-bar-t">Scheduled reports are e-mailed to the people you choose; share links open without an account.</span> : <h3>Report delivery</h3>}
        {may && <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEdit("new")}>New schedule</Button>}
      </div>
      {ov.data && !ov.data.email_configured && (
        <div className="rd-note"><Mail size={16} /><span>{me?.user.is_superadmin ? "No e-mail server is set up yet, so scheduled e-mails cannot go out. Add one in Admin → E-mail. Share links work without it." : "Scheduled e-mails are not available yet. Share links work in the meantime."}</span></div>
      )}
      <div className="rd-list">
        {(ov.data?.schedules ?? []).length === 0 && <p className="subtle">No schedules yet.</p>}
        {(ov.data?.schedules ?? []).map((s) => {
          return (
            <div key={s.id} className={`rd-item ${s.enabled ? "" : "is-off"}`}>
              <span className="rd-ic"><CalendarClock size={18} /></span>
              <div className="rd-main">
                <b>{s.name}</b>
                <span className="subtle" data-no-i18n>{describe(s)}</span>
                <span className="subtle" data-no-i18n>{`${L("To", "إلى")}: ${s.recipients.join(", ")}`}</span>
                <span className="rd-meta" data-no-i18n>
                  {s.enabled && s.next_run_at && <span>{`${L("Next", "الإرسال القادم")}: ${when(s.next_run_at)}`}</span>}
                  {!s.enabled && <span>{L("Paused", "متوقف")}</span>}
                  {s.last_status === "sent" && <span className="rd-ok">{`${L("Last sent", "آخر إرسال")}: ${when(s.last_sent_at)}`}</span>}
                  {s.last_status === "failed" && <span className="rd-err" title={s.last_error ?? ""}>{`${L("Last attempt failed", "فشلت آخر محاولة")}: ${s.last_error}`}</span>}
                </span>
              </div>
              {may && (
                <div className="rd-actions">
                  <Switch checked={s.enabled} onChange={(v) => toggle(s, v)} />
                  <Button size="sm" icon={<Send size={14} />} loading={busy === `send${s.id}`} disabled={!ov.data?.email_configured} onClick={() => sendNow(s)}>Send now</Button>
                  <Button size="sm" variant="ghost" icon={<Pencil size={14} />} aria-label="Edit" onClick={() => setEdit(s)} />
                  <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label="Delete" loading={busy === `del${s.id}`}
                    onClick={() => act(`del${s.id}`, () => api(`/reports/schedules/${s.id}`, { method: "DELETE" }), "Schedule deleted")} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(ov.data?.shares ?? []).length > 0 && (
        <>
          <h4 className="rd-h">Open share links</h4>
          <div className="rd-list">
            {ov.data!.shares.map((s) => (
              <div key={s.id} className="rd-item">
                <span className="rd-ic"><Link2 size={18} /></span>
                <div className="rd-main">
                  <b>{s.title}</b>
                  <span className="subtle" data-no-i18n>{`${FMT_LABEL[s.format]} · ${s.lang === "ar" ? "العربية" : "English"} · ${L("valid until", "صالح حتى")} ${when(s.expires_at)}`}</span>
                  <span className="rd-meta" data-no-i18n><span>{L(`Opened ${s.opens} times`, `فُتح ${s.opens} مرة`)}</span>
                    {s.last_opened_at && <span>{`${L("last", "آخرها")} ${when(s.last_opened_at)}`}</span>}</span>
                </div>
                <div className="rd-actions">
                  <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => { navigator.clipboard?.writeText(s.url); toast("Link copied"); }}>Copy link</Button>
                  {may && <Button size="sm" variant="ghost" loading={busy === `rv${s.id}`} onClick={() => act(`rv${s.id}`, () => api(`/reports/shares/${s.id}`, { method: "DELETE" }), "Link revoked")}>Revoke</Button>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {edit && <ScheduleModal value={edit === "new" ? null : edit} timezone={ov.data?.timezone ?? ""} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); ov.reload(); }} />}
    </div>
  );
}

function ScheduleModal({ value, timezone, onClose, onSaved }: { value: Schedule | null; timezone: string; onClose: () => void; onSaved: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const fields = useApi<FieldT[]>("/fields");
  const seasons = useApi<Season[]>("/seasons");
  const vra = useApi<{ crops: string[] }>("/analytics/vra");
  const [s, setS] = useState<Omit<Schedule, "id" | "next_run_at" | "last_sent_at" | "last_status" | "last_error">>(value ?? {
    name: "Weekly field report", kind: "field", field_ids: [], season_id: null, format: "pdf", lang: currentLang() === "ar" ? "ar" : "en",
    frequency: "weekly", weekday: 6, day_of_month: 1, hour: 7, recipients: me?.user.email ? [me.user.email] : [], prices: {}, enabled: true,
  });
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof s>) => setS({ ...s, ...p });
  useEffect(() => {
    if (!vra.data || s.kind !== "season") return;
    const fill: Record<string, number> = { ...s.prices };
    vra.data.crops.forEach((c) => { if (!fill[c.toLowerCase()]) { try { const v = Number(localStorage.getItem(`ags.cropPrice.${c.toLowerCase()}`)); if (v) fill[c.toLowerCase()] = v; } catch { /* storage blocked */ } } });
    setS((x) => ({ ...x, prices: fill }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vra.data, s.kind]);

  const addEmail = () => {
    const e = email.trim().replace(/[,;]$/, "");
    if (!e) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { toast("Enter a valid e-mail address", true); return; }
    if (!s.recipients.includes(e)) set({ recipients: [...s.recipients, e] });
    setEmail("");
  };
  const save = async () => {
    setBusy(true);
    try {
      const pending = email.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) ? [...s.recipients, email.trim()] : s.recipients;
      const body = { ...s, recipients: pending, field_ids: s.kind === "field" || s.kind === "brief" ? s.field_ids : [] };
      await api(value ? `/reports/schedules/${value.id}` : "/reports/schedules", { method: value ? "PUT" : "POST", body });
      toast("Schedule saved");
      onSaved();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const allFields = s.field_ids.length === 0;

  return (
    <Modal title={value ? "Edit schedule" : "New schedule"} wide onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!s.name.trim() || (s.recipients.length === 0 && !email.trim())} onClick={save}>Save schedule</Button></>}>
      <div className="rd-form">
        <Field label="Name"><Input value={s.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Report">
          <Segmented options={[{ id: "brief", label: "Weekly brief" }, { id: "month", label: "Farm month" }, { id: "field", label: "Field report" }, { id: "season", label: "Season report" }]} value={s.kind}
            onChange={(k) => set({ kind: k, ...((k === "brief" || k === "month") && s.format === "docx" ? { format: "pdf" as Fmt } : {}), ...(k === "month" ? { frequency: "monthly" as const, day_of_month: 1 } : {}) })} />
        </Field>
        {(s.kind === "field" || s.kind === "brief") && (
          <Field label="Fields">
            <div className="rd-fields">
              <label className="rd-chk"><input type="checkbox" checked={allFields} onChange={() => set({ field_ids: [] })} /><span>All fields</span></label>
              {(fields.data ?? []).map((f) => (
                <label key={f.id} className="rd-chk"><input type="checkbox" checked={!allFields && s.field_ids.includes(f.id)}
                  onChange={(e) => set({ field_ids: e.target.checked ? [...s.field_ids, f.id] : s.field_ids.filter((x) => x !== f.id) })} /><span data-no-i18n>{f.name}</span></label>
              ))}
            </div>
          </Field>
        )}
        <div className="grid grid-3">
          <Field label="Format">
            <select className="select" value={s.format} onChange={(e) => set({ format: e.target.value as Fmt })}>
              <option value="pdf">PDF (recommended)</option>{s.kind !== "brief" && s.kind !== "month" && <option value="docx">Word</option>}<option value="xlsx">Excel</option>
            </select></Field>
          <Field label="Language">
            <select className="select" value={s.lang} onChange={(e) => set({ lang: e.target.value as "en" | "ar" })}>
              <option value="ar">العربية</option><option value="en">English</option>
            </select></Field>
          {s.kind !== "brief" && s.kind !== "month" && <Field label="Season">
            <select className="select" value={s.season_id ?? ""} onChange={(e) => set({ season_id: e.target.value || null })}>
              <option value="">{s.kind === "field" ? "Last 12 months" : "All seasons (latest harvest per field)"}</option>
              {(seasons.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></Field>}
        </div>
        <div className="grid grid-3">
          <Field label="How often">
            <select className="select" value={s.frequency} onChange={(e) => set({ frequency: e.target.value as "weekly" | "monthly" })}>
              <option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select></Field>
          {s.frequency === "weekly" ? (
            <Field label="Day">
              <select className="select" value={s.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
                {DAYS.map((d, i) => <option key={d} value={i} data-no-i18n>{L(d, DAYS_AR[i])}</option>)}
              </select></Field>
          ) : (
            <Field label="Day of the month">
              <select className="select" value={s.day_of_month} onChange={(e) => set({ day_of_month: Number(e.target.value) })}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
              </select></Field>
          )}
          <Field label="Time" hint={timezone ? L(`Time zone: ${timezone}`, `المنطقة الزمنية: ${timezone}`) : undefined}>
            <select className="select" value={s.hour} onChange={(e) => set({ hour: Number(e.target.value) })}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hh(h)}</option>)}
            </select></Field>
        </div>
        <Field label="Send to">
          <div className="rd-emails">
            {s.recipients.map((r) => (
              <span key={r} className="rd-chip" data-no-i18n>{r}<button type="button" aria-label="Remove" onClick={() => set({ recipients: s.recipients.filter((x) => x !== r) })}>×</button></span>
            ))}
            <input className="rd-email-input" type="email" value={email} placeholder="name@example.com" onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === "," || e.key === ";") { e.preventDefault(); addEmail(); } }} onBlur={addEmail} />
          </div>
        </Field>
        {s.kind === "season" && (vra.data?.crops.length ?? 0) > 0 && (
          <Field label="Crop prices per tonne (for the money figures)">
            <div className="rd-prices">
              {vra.data!.crops.map((c) => (
                <label key={c} className="vr-price"><span>{c}</span>
                  <input className="input num" type="number" min={0} step={10} value={s.prices[c.toLowerCase()] || ""} placeholder="—"
                    onChange={(e) => set({ prices: { ...s.prices, [c.toLowerCase()]: Number(e.target.value) } })} /></label>
              ))}
            </div>
          </Field>
        )}
        <Switch checked={s.enabled} onChange={(v) => set({ enabled: v })} label="Active" />
      </div>
    </Modal>
  );
}

/** Share a report as a link (WhatsApp, e-mail, copy). The link opens a fresh report without signing in, until it expires. */
export function ShareReportModal({ body, title, onClose }: { body: Record<string, unknown>; title: string; onClose: () => void }) {
  const toast = useToast();
  const [days, setDays] = useState(14);
  const [link, setLink] = useState<{ url: string; title: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try { setLink(await api("/reports/shares", { body: { ...body, days } })); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const msg = link ? `${title}\n${link.url}` : "";
  return (
    <Modal title="Share report" onClose={onClose}
      footer={link ? <Button onClick={onClose}>Done</Button> : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<Link2 size={15} />} loading={busy} onClick={create}>Create link</Button></>}>
      {!link ? (
        <div className="col gap-3">
                    <Field label="Link valid for">
            <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 7, 14, 30, 90].map((d) => <option key={d} value={d} data-no-i18n>{d === 1 ? L("1 day", "يوم واحد") : L(`${d} days`, `${d} يوماً`)}</option>)}
            </select></Field>
          {(body.kind === "field" || body.kind === "weather") && <p className="subtle">Creating the link uses 2 credits; opening it is free.</p>}
        </div>
      ) : (
        <div className="col gap-3">
          <div className="rd-link" data-no-i18n>{link.url}</div>
          <div className="row wrap" style={{ gap: 8 }}>
            <Button variant="primary" icon={<MessageCircle size={15} />} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener")}>WhatsApp</Button>
            <Button icon={<Mail size={15} />} onClick={() => { window.location.href = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(msg)}`; }}>E-mail</Button>
            <Button icon={<Copy size={15} />} onClick={() => { navigator.clipboard?.writeText(link.url); toast("Link copied"); }}>Copy link</Button>
          </div>
          <p className="subtle" data-no-i18n>{L(`Valid until ${when(link.expires_at)}. You can revoke it any time in Settings → Report delivery.`,
            `صالح حتى ${when(link.expires_at)}. يمكنك إلغاؤه في أي وقت من الإعدادات ← تسليم التقارير.`)}</p>
        </div>
      )}
    </Modal>
  );
}
