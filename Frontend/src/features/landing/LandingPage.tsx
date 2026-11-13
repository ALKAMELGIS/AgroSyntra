import { ArrowRight, BarChart3, Cpu, Globe, Layers, Map as MapIcon, Menu, Satellite, MessagesSquare, Tractor, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { getLang, setLang } from "@/lib/i18n";
import "./landing.css";

/** The system's front door at "/": what AgroSyntra is, with Login and Get started. Open to everyone — nobody is sent
 *  to the login page from here; signed-in people get a way straight back to their dashboard instead. */

const EN = {
  nav: [["features", "Features"], ["how", "How it works"], ["who", "Who it's for"], ["faq", "FAQ"]] as [string, string][],
  login: "Login", start: "Get started", dash: "Open dashboard", lang: "العربية", menu: "Menu",
  eyebrow: "Precision agriculture — from orbit to row",
  h1a: "Every field,", h1b: "seen from space.",
  lead: "Satellite intelligence, variable-rate maps and machinery on one calm map — for farms that run on data.",
  facts: [["10 m", "per pixel"], ["~5 days", "between passes"], ["22", "indices"], ["AR · EN", "every screen"]] as [string, string][],
  featEy: "Features", featT: "Six disciplines, one map.",
  feats: [
    ["GIS", "Every farm on one map", "Fields, zones, machines, notes and imagery as layers of one workspace."],
    ["Satellite intelligence", "22 indices, every pass", "Vegetation, chlorophyll, water and soil — cloud-filtered and charted over the season."],
    ["Precision agriculture", "Rates that follow the field", "Productivity zones turn into variable-rate maps for John Deere, ISOXML and Shapefile terminals."],
    ["AI", "Decisions, explained", "Automatic field boundaries, data-driven zoning and advice that shows its reasons."],
    ["IoT", "Machines that report in", "Traccar, OsmAnd, John Deere and Trimble telemetry, live on the same map."],
    ["Analytics", "Seasons that add up", "Yield, water balance, operations and costs in reports you can share as PDF, Word or Excel."],
  ] as [string, string, string][],
  howEy: "How it works", howT: "From orbit to the row, in four steps.",
  how: [["Draw or import your fields", "Shapefile, GeoJSON or ISOXML boundaries, or trace them on the map."], ["Watch every pass", "New Sentinel-2 images arrive about every five days; cloudy pixels are filtered out."], ["Zone and prescribe", "Stable high and low zones become rate maps for seed, fertiliser and water."], ["Report and repeat", "Operations, yield and costs close the season and feed the next one."]] as [string, string][],
  whoEy: "Who it's for", whoT: "Built for the people who run the season.",
  who: [
    ["Farm managers", ["Every field's condition on one map, every morning", "Variable-rate maps straight to the terminal", "Season and field reports in PDF, Word and Excel", "Alerts on WhatsApp for heat, frost and crop stress"]],
    ["Agronomists & consultants", ["22 indices, cloud-filtered, on a season curve", "Productivity zones from several seasons", "Soil sampling plans and scouting notes in the field", "Trials with treatment and control strips"]],
  ] as [string, string[]][],
  faqEy: "Questions", faqT: "Good to know.",
  faq: [["Which satellites does it use?", "Sentinel-2 L2A from the Copernicus programme: 10 m pixels, a new pass about every five days. Sentinel Hub can be connected for faster rendering."], ["Does it work in Arabic?", "Yes. Every screen, report and WhatsApp alert is available in Arabic and English, right-to-left included."], ["Which machines and terminals?", "Prescriptions export as ISOXML, Shapefile, GeoJSON, CSV and GeoTIFF, and can be sent to John Deere Operations Center. Trackers connect through Traccar, OsmAnd, John Deere and Trimble."], ["Is there a mobile app?", "The web app works on any phone and tablet; the field app for Android and iOS shares the same account and data."], ["Who owns the data?", "You do. Each organisation's data is isolated, access is by role, and every admin change is audited."]] as [string, string][],
  ctaT: "Your fields are already being photographed.", ctaP: "Start reading them — the free plan needs no card.",
  foot: "Contains modified Copernicus Sentinel data. Weather by Open-Meteo.",
};
type Copy = typeof EN;
const AR: Copy = {
  nav: [["features", "المزايا"], ["how", "كيف يعمل"], ["who", "لمن صُمم"], ["faq", "الأسئلة"]],
  login: "تسجيل الدخول", start: "ابدأ الآن", dash: "فتح لوحة التحكم", lang: "English", menu: "القائمة",
  eyebrow: "الزراعة الدقيقة — من المدار إلى السطر",
  h1a: "كل حقل،", h1b: "تراه من الفضاء.",
  lead: "ذكاء الأقمار الصناعية وخرائط المعدل المتغير والآليات على خريطة واحدة هادئة — لمزارع تُدار بالبيانات.",
  facts: [["10 م", "للبكسل"], ["~5 أيام", "بين كل مرور"], ["22", "مؤشراً"], ["عربي · EN", "كل شاشة"]],
  featEy: "المزايا", featT: "ستة تخصصات، خريطة واحدة.",
  feats: [
    ["GIS", "كل مزرعة على خريطة واحدة", "الحقول والمناطق والآليات والملاحظات والصور كطبقات في مساحة عمل واحدة."],
    ["ذكاء الأقمار الصناعية", "22 مؤشراً في كل مرور", "النمو والكلوروفيل والمياه والتربة — بعد تنقية السحب وعلى منحنى الموسم."],
    ["الزراعة الدقيقة", "معدلات تتبع الحقل", "المناطق الإنتاجية تصبح خرائط معدل متغير لشاشات John Deere وISOXML وShapefile."],
    ["الذكاء الاصطناعي", "قرارات مع أسبابها", "حدود الحقول تلقائياً، وتقسيم مبني على البيانات، وتوصيات تشرح نفسها."],
    ["إنترنت الأشياء", "آليات ترسل بياناتها", "أجهزة Traccar وOsmAnd وJohn Deere وTrimble مباشرة على الخريطة نفسها."],
    ["التحليلات", "مواسم واضحة الأرقام", "الإنتاجية وميزان الماء والعمليات والتكاليف في تقارير تُشارك بصيغ PDF وWord وExcel."],
  ],
  howEy: "كيف يعمل", howT: "من المدار إلى السطر، في أربع خطوات.",
  how: [["ارسم حقولك أو استوردها", "حدود Shapefile أو GeoJSON أو ISOXML، أو ارسمها على الخريطة."], ["تابع كل مرور", "صور Sentinel-2 جديدة كل خمسة أيام تقريباً، مع حذف البكسلات الغائمة."], ["قسّم واكتب الوصفة", "المناطق الثابتة القوية والضعيفة تصبح خرائط معدل للبذور والسماد والماء."], ["قدّم التقرير وكرّر", "العمليات والإنتاجية والتكاليف تُغلق الموسم وتغذي الموسم التالي."]],
  whoEy: "لمن صُمم", whoT: "صُمم لمن يدير الموسم.",
  who: [
    ["مديرو المزارع", ["حالة كل حقل على خريطة واحدة كل صباح", "خرائط المعدل المتغير مباشرة إلى شاشة الآلة", "تقارير الموسم والحقل بصيغ PDF وWord وExcel", "تنبيهات واتساب للحر والصقيع وإجهاد المحصول"]],
    ["المهندسون الزراعيون والمستشارون", ["22 مؤشراً بعد تنقية السحب على منحنى الموسم", "مناطق إنتاجية من عدة مواسم", "خطط أخذ عينات التربة وملاحظات ميدانية", "تجارب بشرائح معاملة ومقارنة"]],
  ],
  faqEy: "أسئلة", faqT: "معلومات مفيدة.",
  faq: [["أي أقمار صناعية يستخدم؟", "Sentinel-2 L2A من برنامج Copernicus: بكسل 10 م ومرور جديد كل خمسة أيام تقريباً. ويمكن ربط Sentinel Hub لعرض أسرع."], ["هل يعمل بالعربية؟", "نعم. كل شاشة وتقرير وتنبيه واتساب متاح بالعربية والإنجليزية، مع الاتجاه من اليمين لليسار."], ["ما الآليات والشاشات المدعومة؟", "تُصدَّر الوصفات بصيغ ISOXML وShapefile وGeoJSON وCSV وGeoTIFF، ويمكن إرسالها إلى John Deere Operations Center. وتتصل أجهزة التتبع عبر Traccar وOsmAnd وJohn Deere وTrimble."], ["هل يوجد تطبيق جوال؟", "تطبيق الويب يعمل على أي هاتف وتابلت، وتطبيق الحقل لأندرويد وiOS يستخدم الحساب والبيانات نفسها."], ["من يملك البيانات؟", "أنت. بيانات كل مؤسسة معزولة، والوصول حسب الدور، وكل تغيير إداري مسجّل."]],
  ctaT: "حقولك تُصوَّر من الفضاء الآن.", ctaP: "ابدأ بقراءتها — الباقة المجانية بلا بطاقة دفع.",
  foot: "يحتوي على بيانات Copernicus Sentinel معدّلة. الطقس من Open-Meteo.",
};

const FEAT_ICONS = [MapIcon, Satellite, Layers, MessagesSquare, Cpu, BarChart3];

/** Three centre pivots and a block, coloured like an NDVI map — drawn here, no photograph. */
function HeroArt() {
  const pivot = (cx: number, cy: number, r: number, id: string, rot: number) => (
    <g>
      <defs>
        <radialGradient id={id} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#1F8A55" /><stop offset="45%" stopColor="#4BA876" /><stop offset="72%" stopColor="#C9DE7A" /><stop offset="100%" stopColor="#E9B04F" />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id})`} />
      {[0.25, 0.45, 0.65, 0.85].map((k) => <circle key={k} cx={cx} cy={cy} r={r * k} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="1" />)}
      <line x1={cx} y1={cy} x2={cx + r * Math.cos(rot)} y2={cy + r * Math.sin(rot)} stroke="rgba(255,255,255,.75)" strokeWidth="2" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="3" fill="#fff" />
    </g>
  );
  return (
    <svg className="ld-art-svg" viewBox="0 0 520 420" role="img" aria-label="Fields coloured by vegetation index">
      <rect width="520" height="420" rx="24" fill="#E9DFC6" />
      <path d="M0 140 L520 120 M0 300 L520 286 M180 0 L196 420 M380 0 L366 420" stroke="#D8C9A4" strokeWidth="6" />
      {pivot(95, 70, 62, "ldp1", -0.6)}
      {pivot(285, 60, 70, "ldp2", 2.2)}
      {pivot(110, 215, 72, "ldp3", 0.9)}
      {pivot(280, 205, 68, "ldp4", -2.4)}
      {pivot(450, 200, 62, "ldp5", 1.4)}
      <rect x="205" y="300" width="150" height="104" rx="6" fill="#4BA876" />
      <rect x="205" y="300" width="150" height="104" rx="6" fill="url(#ldrows)" />
      <defs><pattern id="ldrows" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 5 H10" stroke="rgba(255,255,255,.22)" strokeWidth="2" /></pattern></defs>
      {pivot(450, 360, 54, "ldp6", 0.2)}
      {pivot(90, 365, 50, "ldp7", 3.0)}
    </svg>
  );
}

function Section({ id, eyebrow, title, children, alt }: { id: string; eyebrow: string; title: string; children: ReactNode; alt?: boolean }) {
  return (
    <section id={id} className={`ld-sec${alt ? " ld-sec--alt" : ""}`} aria-labelledby={`${id}-t`}>
      <div className="ld-wrap">
        <p className="ld-eyebrow"><i />{eyebrow}</p>
        <h2 id={`${id}-t`}>{title}</h2>
        {children}
      </div>
    </section>
  );
}

export default function LandingPage() {
  const { me } = useAuth();
  const t = getLang() === "ar" ? AR : EN;
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on(); window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => { document.title = "AgroSyntra — precision agriculture"; }, []);
  const jump = (id: string) => { setMenu(false); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const actions = me ? (
    <Link className="btn btn-primary" to="/dashboard">{t.dash}<ArrowRight size={16} className="ld-flip" aria-hidden /></Link>
  ) : (
    <>
      <Link className="btn btn-ghost ld-login" to="/login">{t.login}</Link>
      <Link className="btn btn-primary" to="/register">{t.start}</Link>
    </>
  );

  return (
    <div className="ld" data-no-i18n>
      <header className={`ld-top${scrolled ? " is-scrolled" : ""}`}>
        <div className="ld-wrap ld-top-in">
          <Link to="/" className="ld-brand" aria-label="AgroSyntra"><Logo size={28} /></Link>
          <nav className="ld-nav" aria-label={t.menu}>
            {t.nav.map(([id, label]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); jump(id); }}>{label}</a>)}
          </nav>
          <div className="ld-acts">
            <button type="button" className="ld-lang" onClick={() => setLang(getLang() === "ar" ? "en" : "ar")}><Globe size={15} aria-hidden />{t.lang}</button>
            {actions}
            <button type="button" className="ld-burger" aria-label={t.menu} aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X size={20} /> : <Menu size={20} />}</button>
          </div>
        </div>
        {menu && (
          <div className="ld-sheet">
            {t.nav.map(([id, label]) => <button key={id} type="button" onClick={() => jump(id)}>{label}</button>)}
            <button type="button" onClick={() => setLang(getLang() === "ar" ? "en" : "ar")}><Globe size={15} aria-hidden /> {t.lang}</button>
            <div className="ld-sheet-acts">
              {me ? <Link className="btn btn-primary" to="/dashboard">{t.dash}</Link> : <><Link className="btn btn-secondary" to="/login">{t.login}</Link><Link className="btn btn-primary" to="/register">{t.start}</Link></>}
            </div>
          </div>
        )}
      </header>

      <main>
        <section className="ld-hero">
          <div className="ld-wrap ld-hero-in">
            <div className="ld-hero-copy">
              <p className="ld-eyebrow"><i />{t.eyebrow}</p>
              <h1>{t.h1a} <em>{t.h1b}</em></h1>
              <p className="ld-lead">{t.lead}</p>
              <div className="ld-cta">
                {me ? <Link className="btn btn-primary btn-lg" to="/dashboard">{t.dash}<ArrowRight size={17} className="ld-flip" aria-hidden /></Link> : (
                  <>
                    <Link className="btn btn-primary btn-lg" to="/register">{t.start}<ArrowRight size={17} className="ld-flip" aria-hidden /></Link>
                    <Link className="btn btn-secondary btn-lg" to="/login">{t.login}</Link>
                  </>
                )}
              </div>
              <dl className="ld-facts">
                {t.facts.map(([v, k]) => <div key={k}><dt>{v}</dt><dd>{k}</dd></div>)}
              </dl>
            </div>
            <div className="ld-art">
              <HeroArt />
              <span className="ld-chip ld-chip--a"><Satellite size={14} aria-hidden />Sentinel-2 · 10 m</span>
              <span className="ld-chip ld-chip--b"><span className="ld-ramp" aria-hidden />NDVI</span>
              <span className="ld-chip ld-chip--c"><Tractor size={14} aria-hidden />ISOXML · Shapefile</span>
            </div>
          </div>
        </section>

        <Section id="features" eyebrow={t.featEy} title={t.featT}>
          <div className="ld-grid">
            {t.feats.map(([k, h, p], i) => {
              const Ic = FEAT_ICONS[i]!;
              return (
                <article key={h} className="ld-card">
                  <span className="ld-card-ic"><Ic size={20} aria-hidden /></span>
                  <small>{k}</small>
                  <h3>{h}</h3>
                  <p>{p}</p>
                </article>
              );
            })}
          </div>
        </Section>

        <Section id="how" eyebrow={t.howEy} title={t.howT} alt>
          <ol className="ld-steps">
            {t.how.map(([h, p], i) => <li key={h}><span className="ld-step-n">{i + 1}</span><h3>{h}</h3><p>{p}</p></li>)}
          </ol>
        </Section>

        <Section id="who" eyebrow={t.whoEy} title={t.whoT}>
          <div className="ld-who">
            {t.who.map(([h, items]) => (
              <article key={h} className="ld-card ld-who-card">
                <h3>{h}</h3>
                <ul>{items.map((x) => <li key={x}>{x}</li>)}</ul>
              </article>
            ))}
          </div>
        </Section>

        <Section id="faq" eyebrow={t.faqEy} title={t.faqT} alt>
          <div className="ld-faq">
            {t.faq.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
          </div>
        </Section>

        <section className="ld-final">
          <div className="ld-wrap ld-final-in">
            <div><h2>{t.ctaT}</h2><p>{t.ctaP}</p></div>
            <div className="ld-cta">{me ? <Link className="btn btn-primary btn-lg" to="/dashboard">{t.dash}</Link> : <><Link className="btn btn-primary btn-lg" to="/register">{t.start}</Link><Link className="btn btn-secondary btn-lg ld-on-dark" to="/login">{t.login}</Link></>}</div>
          </div>
        </section>
      </main>

      <footer className="ld-foot">
        <div className="ld-wrap ld-foot-in">
          <Logo size={22} />
          <span>{t.foot}</span>
          <span>© {new Date().getFullYear()} AgroSyntra</span>
        </div>
      </footer>
    </div>
  );
}
