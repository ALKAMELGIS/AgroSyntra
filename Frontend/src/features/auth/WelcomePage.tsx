import { Check, FileUp, PenTool } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Alert, Button, Field, Input, Logo } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/hooks";
import { getLang } from "@/lib/i18n";
import "./auth.css";

const CROPS = ["Date palm", "Alfalfa", "Rhodes grass", "Wheat", "Barley", "Maize", "Sorghum", "Vegetables", "Citrus", "Olive", "Mango", "Cotton"];
const COUNTRIES: [string, string][] = [["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"], ["OM", "Oman"], ["QA", "Qatar"], ["KW", "Kuwait"], ["BH", "Bahrain"], ["EG", "Egypt"], ["SD", "Sudan"], ["JO", "Jordan"], ["MA", "Morocco"], ["DZ", "Algeria"], ["TN", "Tunisia"], ["IQ", "Iraq"], ["", "Other"]];

/** The first minutes after sign-up: name the farm and its crops, then the first field (draw it, or bring a file).
 *  Two short steps, each skippable; the 14-day trial is already running. */
export function WelcomePage() {
  const { me, org, reload } = useAuth();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [name, setName] = useState(org?.org_name ?? "");
  const [country, setCountry] = useState("AE");
  const [crops, setCrops] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!me) return <Navigate to="/login" replace />;
  const ar = getLang() === "ar";
  const toggle = (c: string) => setCrops((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const list = [...crops, ...other.split(",").map((s) => s.trim()).filter(Boolean)];
      await api("/orgs/current", { method: "PATCH", body: { name: name.trim() || org?.org_name, country: country || null, crops: list } });
      await reload();
      setStep(1);
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  const finish = async (to: string) => {
    await api("/orgs/current", { method: "PATCH", body: { onboarded: true } }).catch(() => {});
    nav(to, { replace: true });
  };
  return (
    <div className="welcome">
      <header className="welcome-top"><Logo size={28} /><button type="button" className="welcome-skip" onClick={() => void finish("/dashboard")}>{ar ? "تخطَّ" : "Skip"}</button></header>
      <main className="welcome-card">
        <div className="welcome-dots" aria-hidden><i className="on" /><i className={step ? "on" : ""} /></div>
        {step === 0 ? (
          <form className="col gap-4" onSubmit={save}>
            <div>
              <h1>{ar ? "مزرعتك" : "Your farm"}</h1>
              <p className="muted">{ar ? "تجربتك المجانية لمدة 14 يوماً بدأت: كل الأدوات مفتوحة." : "Your 14-day trial has started: every tool is open."}</p>
            </div>
            {err && <Alert tone="error">{err}</Alert>}
            <Field label={ar ? "اسم المزرعة أو الشركة" : "Farm or company name"}><Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label={ar ? "الدولة" : "Country"}>
              <select className="select" value={country} onChange={(e) => setCountry(e.target.value)}>
                {COUNTRIES.map(([c, n]) => <option key={c || "x"} value={c}>{n}</option>)}
              </select>
            </Field>
            <div className="col gap-2">
              <span className="field-label">{ar ? "ماذا تزرع؟" : "What do you grow?"}</span>
              <div className="welcome-crops" role="group">
                {CROPS.map((c) => (
                  <button key={c} type="button" aria-pressed={crops.includes(c)} className={crops.includes(c) ? "on" : ""} onClick={() => toggle(c)}>
                    {crops.includes(c) && <Check size={14} aria-hidden />}{c}
                  </button>
                ))}
              </div>
              <Input placeholder={ar ? "محاصيل أخرى، مفصولة بفواصل" : "Other crops, separated by commas"} value={other} onChange={(e) => setOther(e.target.value)} />
            </div>
            <Button variant="primary" size="lg" loading={busy} type="submit">{ar ? "التالي" : "Next"}</Button>
          </form>
        ) : (
          <div className="col gap-4">
            <div>
              <h1>{ar ? "حقلك الأول" : "Your first field"}</h1>
              <p className="muted">{ar ? "ارسم حدوده على الخريطة، أو أحضر ملفاً جاهزاً (KML أو Shapefile أو GeoJSON)." : "Draw its edges on the map, or bring a file you have (KML, Shapefile or GeoJSON)."}</p>
            </div>
            <div className="welcome-choices">
              <button type="button" onClick={() => void finish("/fields?draw=1")}><PenTool size={22} aria-hidden /><b>{ar ? "ارسمه على الخريطة" : "Draw it on the map"}</b><span>{ar ? "انقر على زواياه" : "Click its corners"}</span></button>
              <button type="button" onClick={() => void finish("/fields?import=1")}><FileUp size={22} aria-hidden /><b>{ar ? "استورد ملفاً" : "Import a file"}</b><span>KML · SHP · GeoJSON</span></button>
            </div>
            <button type="button" className="welcome-later" onClick={() => void finish("/dashboard")}>{ar ? "لاحقاً" : "Later"}</button>
          </div>
        )}
      </main>
    </div>
  );
}
