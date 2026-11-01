import { ArrowRight, BarChart3, Check, CloudSun, Layers, Menu, MessageCircle, Satellite, Tractor, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const API = ((import.meta.env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
const APP = ((import.meta.env.VITE_APP_URL as string | undefined) || "http://localhost:5173").replace(/\/$/, "");

type Lang = "en" | "ar";
type Copy = typeof TX_EN;
type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[] };

const TX_EN = {
    nav: ["Platform", "How it works", "Pricing"], signin: "Sign in", start: "Start free", lang: "العربية",
    h1a: "Every field.", h1b: "Seen from space.",
    lead: "Satellite monitoring, variable-rate maps and clear reports — for farms that run on data.",
    facts: [["10 m", "resolution"], ["5 days", "revisit"], ["Web · iOS · Android", ""]],
    chips: ["NDVI 0.82", "Pivot 3 · irrigate today"],
    stripT: "Works with",
    platT: "One platform for the whole season",
    feats: [
      [Satellite, "Crop monitoring", "NDVI and moisture maps after every clear satellite pass."],
      [Layers, "Productivity zones", "Stable high and low areas from several seasons."],
      [Tractor, "Variable rate", "Prescriptions sent straight to John Deere and ISOXML terminals."],
      [CloudSun, "Weather & irrigation", "Forecasts, spray windows and soil-water balance per field."],
      [BarChart3, "Clear reports", "Season and field reports in PDF, Word and Excel."],
      [MessageCircle, "Alerts on WhatsApp", "Heat, frost, crop stress and machinery — where farmers already are."],
    ] as [typeof Satellite, string, string][],
    howT: "How it works",
    steps: [["Monitor", "Fields are watched from orbit, automatically."], ["Zone", "The field is split by real productivity."], ["Apply", "Rates follow the zones, machines follow the map."], ["Report", "Results and next steps, in one page."]],
    darkT: "Built for the people who run the farm",
    darkP: "Owners see the result. Agronomists get the detail. Operators get the map.",
    darkS: [["Arabic & English", "Every screen and report"], ["White & dark", "Two themes, one look"], ["Your data", "Isolated, encrypted, audited"]],
    priceT: "Simple pricing", monthly: "Monthly", yearly: "Yearly", popular: "Most popular", free: "Free", perM: "/month", perY: "/year",
    credits: "credits / month", unlimited: "unlimited ha", choose: "Choose", priceErr: "Live pricing is unavailable right now.",
    ctaT: "Your fields are already being photographed.", ctaP: "Start reading them.",
    foot: "Contains modified Copernicus Sentinel data. Weather by Open-Meteo.",
};
const TX: Record<Lang, Copy> = { en: TX_EN, ar: {
    nav: ["المنصة", "كيف تعمل", "الأسعار"], signin: "تسجيل الدخول", start: "ابدأ مجاناً", lang: "English",
    h1a: "كل حقل.", h1b: "من الفضاء.",
    lead: "مراقبة بالأقمار الصناعية، وخرائط معدل متغير، وتقارير واضحة — لمزارع تُدار بالبيانات.",
    facts: [["10 م", "دقة الصورة"], ["5 أيام", "تكرار المرور"], ["ويب · iOS · Android", ""]],
    chips: ["NDVI 0.82", "المحور 3 · اسقِ اليوم"],
    stripT: "يعمل مع",
    platT: "منصة واحدة للموسم كله",
    feats: [
      [Satellite, "مراقبة المحاصيل", "خرائط النمو والرطوبة بعد كل مرور صافٍ للقمر الصناعي."],
      [Layers, "المناطق الإنتاجية", "المناطق القوية والضعيفة الثابتة عبر عدة مواسم."],
      [Tractor, "المعدل المتغير", "وصفات تُرسل مباشرة إلى شاشات John Deere وISOXML."],
      [CloudSun, "الطقس والري", "توقعات ونوافذ الرش وميزان ماء التربة لكل حقل."],
      [BarChart3, "تقارير واضحة", "تقارير الموسم والحقل بصيغ PDF وWord وExcel."],
      [MessageCircle, "تنبيهات واتساب", "الحر والصقيع وإجهاد المحصول والآليات — حيث يوجد المزارع."],
    ] as [typeof Satellite, string, string][],
    howT: "كيف تعمل",
    steps: [["راقب", "الحقول تحت المراقبة من المدار تلقائياً."], ["قسّم", "يُقسَّم الحقل حسب إنتاجيته الفعلية."], ["طبّق", "المعدلات تتبع المناطق، والآليات تتبع الخريطة."], ["قرّر", "النتائج والخطوة التالية في صفحة واحدة."]],
    darkT: "صُممت لمن يدير المزرعة",
    darkP: "المالك يرى النتيجة، والمهندس يرى التفاصيل، والمشغّل يرى الخريطة.",
    darkS: [["العربية والإنجليزية", "في كل شاشة وتقرير"], ["أبيض وداكن", "مظهران بروح واحدة"], ["بياناتك", "معزولة ومشفّرة ومُراجَعة"]],
    priceT: "أسعار بسيطة", monthly: "شهري", yearly: "سنوي", popular: "الأكثر طلباً", free: "مجاني", perM: "/شهر", perY: "/سنة",
    credits: "رصيد / شهر", unlimited: "مساحة غير محدودة", choose: "اختر", priceErr: "الأسعار غير متاحة الآن.",
    ctaT: "حقولك تُصوَّر من الفضاء الآن.", ctaP: "ابدأ بقراءتها.",
    foot: "يحتوي على بيانات Copernicus Sentinel معدّلة. الطقس من Open-Meteo.",
  },
};
const FEATURES: Record<string, [string, string]> = {
  fields: ["Field management", "إدارة الحقول"], ndvi: ["NDVI monitoring", "مراقبة NDVI"], ndmi: ["Moisture (NDMI)", "الرطوبة (NDMI)"], ndwi: ["Water (NDWI)", "المياه (NDWI)"],
  timeseries: ["Season curves", "منحنيات الموسم"], mapswipe: ["Map compare", "مقارنة الخرائط"], zones: ["Productivity zones", "المناطق الإنتاجية"],
  prescriptions: ["Variable-rate maps", "خرائط المعدل المتغير"], sampling: ["Soil sampling", "عينات التربة"], trials: ["Field trials", "التجارب الحقلية"],
  weather: ["Weather", "الطقس"], notes: ["Scouting notes", "ملاحظات ميدانية"], operations: ["Operations", "العمليات"], reports: ["Reports", "التقارير"],
  insights: ["Decision support", "دعم القرار"], api: ["API access", "واجهة API"], priority_support: ["Priority support", "دعم مُقدَّم"],
};
const PARTNERS = ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Open-Meteo", "WhatsApp"];
const money = (c: number, cur: string, lang: Lang) => new Intl.NumberFormat(lang === "ar" ? "ar-AE" : "en", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(c / 100);

function Logo() {
  return (
    <a href="#top" className="logo" aria-label="AgroSyntra">
      <img src="/brand/agrosyntra-mark.svg" alt="" width={34} height={34} />
      <span dir="ltr">Agro<b>Syntra</b></span>
    </a>
  );
}

function Scene() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    import("./scene/farmScene").then(({ mountFarmScene }) => {
      if (alive && ref.current) {
        try { off = mountFarmScene(ref.current, { theme: "light" }); } catch { ref.current.classList.add("no-webgl"); }
      }
    });
    return () => { alive = false; off?.(); };
  }, []);
  return <div ref={ref} className="scene" />;
}

function Pricing({ t, lang }: { t: Copy; lang: Lang }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [err, setErr] = useState(false);
  const [yearly, setYearly] = useState(false);
  useEffect(() => { fetch(`${API}/api/v1/plans`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setPlans).catch(() => setErr(true)); }, []);
  return (
    <section id="pricing" className="section">
      <div className="head reveal">
        <h2>{t.priceT}</h2>
        <div className="toggle"><button aria-pressed={!yearly} onClick={() => setYearly(false)}>{t.monthly}</button><button aria-pressed={yearly} onClick={() => setYearly(true)}>{t.yearly} <em>−17%</em></button></div>
      </div>
      {err && <p className="muted center">{t.priceErr}</p>}
      {!plans && !err && <div className="plans">{[0, 1, 2, 3].map((i) => <div key={i} className="plan ghost" />)}</div>}
      {plans && (
        <div className="plans">
          {plans.map((p) => {
            const price = yearly ? p.price_yearly_cents : p.price_monthly_cents;
            const featured = p.code === "professional";
            return (
              <div key={p.id} className={`plan reveal ${featured ? "featured" : ""}`}>
                <div className="plan-top"><h3>{p.name}</h3>{featured && <span className="tag">{t.popular}</span>}</div>
                <div className="price">{price === 0 ? t.free : money(price, p.currency, lang)}{price > 0 && <small>{yearly ? t.perY : t.perM}</small>}</div>
                <p className="plan-meta">{p.monthly_credits.toLocaleString()} {t.credits} · {p.limits.max_area_ha != null ? `${p.limits.max_area_ha.toLocaleString()} ha` : t.unlimited}</p>
                <a className={`btn ${featured ? "btn-primary" : "btn-line"}`} href={`${APP}/register?plan=${p.code}`}>{price === 0 ? t.start : `${t.choose} ${p.name}`}</a>
                <ul>{p.features.slice(0, 6).map((f) => <li key={f}><Check size={14} />{FEATURES[f]?.[lang === "ar" ? 1 : 0] ?? f.replace(/_/g, " ")}</li>)}</ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function Home() {
  const [lang, setLang] = useState<Lang>(() => { try { return (localStorage.getItem("ags.lang") as Lang) || (navigator.language.startsWith("ar") ? "ar" : "en"); } catch { return "en"; } });
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const t = TX[lang];
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    try { localStorage.setItem("ags.lang", lang); } catch { /* storage blocked */ }
  }, [lang]);
  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.12 });
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [lang]);
  const ids = ["platform", "how", "pricing"];

  return (
    <div id="top">
      <header className={`nav ${scrolled ? "scrolled" : ""}`}>
        <Logo />
        <nav className={menu ? "open" : ""} onClick={() => setMenu(false)}>
          {t.nav.map((n, i) => <a key={n} href={`#${ids[i]}`}>{n}</a>)}
          <button type="button" className="lang" onClick={() => setLang(lang === "ar" ? "en" : "ar")}>{t.lang}</button>
          <a href={`${APP}/login`} className="signin">{t.signin}</a>
          <a href={`${APP}/register`} className="btn btn-primary">{t.start}</a>
        </nav>
        <button className="burger" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X /> : <Menu />}</button>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <h1>{t.h1a}<br /><span>{t.h1b}</span></h1>
          <p className="lead">{t.lead}</p>
          <div className="cta">
            <a className="btn btn-primary btn-lg" href={`${APP}/register`}>{t.start} <ArrowRight size={18} className="flip" /></a>
            <a className="btn btn-line btn-lg" href={`${APP}/login`}>{t.signin}</a>
          </div>
          <div className="facts">{t.facts.map(([a, b]) => <span key={a}><b>{a}</b>{b && <em>{b}</em>}</span>)}</div>
        </div>
        <div className="hero-visual">
          <Scene />
          <div className="chip c1"><i className="dot" />{t.chips[0]}</div>
          <div className="chip c2">{t.chips[1]}</div>
        </div>
      </section>

      <div className="strip"><span>{t.stripT}</span>{PARTNERS.map((p) => <b key={p} dir="ltr">{p}</b>)}</div>

      <section id="platform" className="section">
        <div className="head reveal"><h2>{t.platT}</h2></div>
        <div className="feats">
          {t.feats.map(([Icon, title, text], i) => (
            <article key={title} className="feat reveal" style={{ transitionDelay: `${(i % 3) * 70}ms` }}>
              <span className="ic"><Icon size={20} strokeWidth={1.75} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="how" className="section">
        <div className="head reveal"><h2>{t.howT}</h2></div>
        <ol className="steps">
          {t.steps.map(([h, p], i) => (
            <li key={h} className="reveal" style={{ transitionDelay: `${i * 80}ms` }}>
              <span className="n">{String(i + 1).padStart(2, "0")}</span>
              <h3>{h}</h3>
              <p>{p}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="dark">
        <div className="dark-in reveal">
          <h2>{t.darkT}</h2>
          <p>{t.darkP}</p>
          <div className="dark-grid">{t.darkS.map(([a, b]) => <div key={a} className="glass"><b>{a}</b><span>{b}</span></div>)}</div>
        </div>
      </section>

      <Pricing t={t} lang={lang} />

      <section className="final reveal">
        <h2>{t.ctaT}<br /><span>{t.ctaP}</span></h2>
        <a className="btn btn-primary btn-lg" href={`${APP}/register`}>{t.start} <ArrowRight size={18} className="flip" /></a>
      </section>

      <footer className="footer">
        <Logo />
        <p>© {new Date().getFullYear()} AgroSyntra · {t.foot}</p>
      </footer>
    </div>
  );
}
