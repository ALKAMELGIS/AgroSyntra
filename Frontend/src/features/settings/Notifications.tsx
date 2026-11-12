import { CloudSun, MessageCircle, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Input, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";

type Prefs = Record<string, unknown> & {
  whatsapp?: boolean; whatsapp_phone?: string; whatsapp_min?: "warning" | "critical"; lang?: "ar" | "en"; whatsapp_error?: string | null;
  weather_brief?: boolean; weather_brief_hour?: number; weather_brief_whatsapp?: boolean; weather_brief_email?: boolean;
  weather_brief_last?: string | null; weather_brief_error?: string | null;
};
type Channels = { email_configured: boolean; whatsapp_configured: boolean };
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Settings → Notifications (personal): WhatsApp alerts with a verified number, and the daily weather brief. */
/** `bare`: inside the Settings panel, which already carries the title. */
export function Notifications({ bare = false }: { bare?: boolean } = {}) {
  const { me } = useAuth();
  const toast = useToast();
  const ch = useApi<Channels>("/alerts/channels");
  const [p, setP] = useState<Prefs | null>(null);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api<Prefs>("/alerts/settings").then(setP).catch((e) => toast(errorMessage(e), true));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) toast(ok); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const save = (patch: Partial<Prefs>) => run("save", async () => { setP(await api<Prefs>("/alerts/settings", { method: "PUT", body: patch })); });
  if (!p) return null;
  const linked = Boolean(p.whatsapp_phone);
  const wa = ch.data?.whatsapp_configured;

  return (
    <div className={bare ? "col gap-4 nt nt--bare" : "card col gap-4 nt"}>
      {!bare && <div className="card-head"><h3>Notifications</h3></div>}

      <section className="nt-sec">
        <div className="nt-title"><span className="nt-ic nt-ic--wa"><MessageCircle size={18} /></span><b>WhatsApp alerts</b></div>
        {!wa && <p className="nt-note">{me?.user.is_superadmin ? "WhatsApp is not connected on this server yet. Connect it in Admin → Platform settings." : "WhatsApp alerts are not available yet. E-mail alerts work in the meantime."}</p>}
        {wa && !linked && (
          <div className="col gap-2">
                        {!sentTo ? (
              <div className="row wrap nt-row">
                <Input className="nt-phone" type="tel" dir="ltr" placeholder="+971 50 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <Button variant="primary" loading={busy === "verify"} disabled={phone.replace(/\D/g, "").length < 8}
                  onClick={() => run("verify", async () => { const r = await api<{ sent_to: string }>("/alerts/whatsapp/verify", { body: { phone, lang: currentLang() === "ar" ? "ar" : "en" } }); setSentTo(r.sent_to); })}>Send code</Button>
              </div>
            ) : (
              <div className="row wrap nt-row">
                <span className="subtle" data-no-i18n>{L(`Code sent to ${sentTo}`, `أُرسل الرمز إلى ${sentTo}`)}</span>
                <Input className="nt-code" inputMode="numeric" dir="ltr" maxLength={6} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
                <Button variant="primary" loading={busy === "confirm"} disabled={code.length !== 6}
                  onClick={() => run("confirm", async () => { setP(await api<Prefs>("/alerts/whatsapp/confirm", { body: { code } })); setSentTo(null); setCode(""); }, "WhatsApp linked")}>Confirm</Button>
                <Button variant="ghost" onClick={() => { setSentTo(null); setCode(""); }}>Change number</Button>
              </div>
            )}
          </div>
        )}
        {linked && (
          <div className="col gap-3">
            <div className="row wrap nt-row">
              <span className="nt-num" data-no-i18n>{p.whatsapp_phone}</span>
              <Button size="sm" icon={<Send size={14} />} loading={busy === "test"} disabled={!wa} onClick={() => run("test", () => api("/alerts/whatsapp/test", { method: "POST" }), "Test message sent")}>Send test</Button>
              <Button size="sm" variant="ghost" loading={busy === "unlink"} onClick={() => run("unlink", async () => setP(await api<Prefs>("/alerts/whatsapp", { method: "DELETE" })), "WhatsApp unlinked")}>Unlink</Button>
            </div>
            <label className="als-row"><span className="grow"><b>Send my alerts to WhatsApp</b></span>
              <input type="checkbox" className="als-sw" checked={Boolean(p.whatsapp)} onChange={(e) => save({ whatsapp: e.target.checked })} /></label>
            <div className="grid grid-2">
              <label className="nt-f"><span>Which alerts</span>
                <select className="select" value={p.whatsapp_min ?? "warning"} onChange={(e) => save({ whatsapp_min: e.target.value as "warning" | "critical" })}>
                  <option value="warning">Warnings and critical</option><option value="critical">Critical only</option>
                </select></label>
              <label className="nt-f"><span>Message language</span>
                <select className="select" value={p.lang ?? "ar"} onChange={(e) => save({ lang: e.target.value as "ar" | "en" })}>
                  <option value="ar">العربية</option><option value="en">English</option>
                </select></label>
            </div>
            {p.whatsapp_error && <p className="nt-err" data-no-i18n>{L("Last message failed: ", "فشلت آخر رسالة: ")}{p.whatsapp_error}</p>}
          </div>
        )}
      </section>

      <section className="nt-sec">
        <div className="nt-title"><span className="nt-ic nt-ic--wx"><CloudSun size={18} /></span><b>Daily weather brief</b>
          <input type="checkbox" className="als-sw" aria-label="Daily weather brief" checked={Boolean(p.weather_brief)} onChange={(e) => save({ weather_brief: e.target.checked })} /></div>
        {p.weather_brief && (
          <div className="col gap-3">
            <div className="grid grid-2">
              <label className="nt-f"><span>Send at</span>
                <select className="select" value={p.weather_brief_hour ?? 6} onChange={(e) => save({ weather_brief_hour: Number(e.target.value) })}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hh(h)}</option>)}
                </select></label>
              <label className="nt-f"><span>Message language</span>
                <select className="select" value={p.lang ?? "ar"} onChange={(e) => save({ lang: e.target.value as "ar" | "en" })}>
                  <option value="ar">العربية</option><option value="en">English</option>
                </select></label>
            </div>
            <div className="row wrap" style={{ gap: 16 }}>
              <label className="nt-chk"><input type="checkbox" checked={Boolean(p.weather_brief_whatsapp)} disabled={!linked} onChange={(e) => save({ weather_brief_whatsapp: e.target.checked })} /><span>WhatsApp</span>
                {!linked && <small>Link a number above first</small>}</label>
              <label className="nt-chk"><input type="checkbox" checked={Boolean(p.weather_brief_email)} onChange={(e) => save({ weather_brief_email: e.target.checked })} /><span>E-mail</span>
                {!ch.data?.email_configured && <small>Not available yet</small>}</label>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button size="sm" loading={busy === "preview"} onClick={() => run("preview", async () => {
                const b = await api<{ heading: string; text: string }>(`/alerts/weather-brief?lang=${p.lang ?? "ar"}`); setPreview(`${b.heading}\n\n${b.text}`);
              })}>Preview</Button>
              <Button size="sm" icon={<Send size={14} />} loading={busy === "brief"} onClick={() => run("brief", () => api("/alerts/weather-brief/send", { method: "POST", signal: AbortSignal.timeout(60_000) }), "Weather brief sent")}>Send to me now</Button>
            </div>
            {preview && <pre className="nt-preview" dir={p.lang === "en" ? "ltr" : "rtl"} data-no-i18n>{preview}</pre>}
            {p.weather_brief_error && <p className="nt-err" data-no-i18n>{L("Last brief failed: ", "فشل آخر ملخص: ")}{p.weather_brief_error}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
