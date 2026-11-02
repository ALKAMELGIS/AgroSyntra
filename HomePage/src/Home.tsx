import { ArrowRight, ArrowUpRight, Check, Menu, Moon, Sun, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";

const CobeGlobe = lazy(() => import("./components/ui/cobe-globe").then((m) => ({ default: m.CobeGlobe })));

const API = ((import.meta.env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
const APP = ((import.meta.env.VITE_APP_URL as string | undefined) || "http://localhost:5173").replace(/\/$/, "");

type Lang = "en" | "ar";
type Theme = "light" | "dark";
type Copy = typeof TX_EN;
type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[] };

const BASE = import.meta.env.BASE_URL;
const S = (n: string) => `${BASE}shots/${n}.webp`;

const TX_EN = {
  nav: ["Platform", "Satellites", "Devices", "Pricing"], signin: "Sign in", start: "Start free", lang: "العربية",
  eyebrow: "Precision agriculture — from orbit to row",
  h1a: "Every field,", h1b: "seen from space.",
  lead: "Satellite intelligence, variable-rate maps and machinery on one calm map — for farms that run on data.",
  seeAll: "Explore the platform",
  chips: [["NDVI", "0.74"], ["Sentinel-2", "10 m"]],
  marq: [["gis", "NDVI map"], ["field", "Field status"], ["rx", "Prescription maps"], ["yieldtab", "Yield analysis"], ["report", "Productivity zones"], ["irrigation", "Irrigation"], ["fleet", "Fleet live"], ["analytics", "Analytics"], ["field-dark", "Black glass theme"]],
  devEy: "One system", devT: "Every screen,", devT2: "the same field.",
  devP: "The workspace you use in the office is the one in your pocket on the pivot — web, tablet and phone.",
  orbEy: "Satellite intelligence", orbT: "Watching from", orbT2: "seven hundred kilometres up.",
  orbP: "Each clear Sentinel-2 pass becomes field-level maps, curves and alerts — automatically.",
  orbF: [["10 m", "per pixel"], ["5 days", "revisit"], ["22", "indices"], ["Auto", "cloud filter"]],
  pins: ["Al Ain · NDMI", "Nile Delta · NDWI", "Punjab · EVI", "Central Valley · NDRE", "Pampas · SAVI"],
  chEy: "The platform", chT: "Six disciplines,", chT2: "one map.",
  chapters: [
    ["GIS", "Every farm on one map", "Fields, zones, machines, notes and imagery as layers of one workspace.", "gis"],
    ["Satellite Intelligence", "22 indices, every pass", "Vegetation, chlorophyll, water and soil — cloud-filtered and charted over the season.", "field"],
    ["Precision Agriculture", "Rates that follow the field", "Productivity zones turn into variable-rate maps for John Deere, ISOXML and Shapefile terminals.", "rx"],
    ["AI", "Decisions, explained", "Automatic field boundaries, data-driven zoning and advice that shows its reasons.", "report"],
    ["IoT", "Machines that report in", "Traccar, OsmAnd, John Deere and Trimble telemetry, live on the same map.", "fleet"],
    ["3D & Digital Twin", "A living model of each field", "Seasons, yield, water balance and layers — in 2D or 3D.", "yieldtab"],
  ] as [string, string, string, string][],
  drEy: "In the air", drT: "Drones and machines,", drT2: "on the same record.",
  drP: "Spray drones, sprayers and tractors are tracked live; every pass over a field becomes a logged operation with its coverage.",
  drF: [["Live", "positions"], ["Auto", "work sessions"], ["Coverage", "per pass"]],
  priceEy: "Pricing", priceT: "Simple, by the hectare.", monthly: "Monthly", yearly: "Yearly", popular: "Most popular", free: "Free", perM: "/month", perY: "/year",
  credits: "credits / month", unlimited: "unlimited ha", choose: "Choose", priceErr: "Live pricing is unavailable right now.",
  ctaT: "Your fields are already", ctaT2: "being photographed.", ctaP: "Start reading them.",
  foot: "Contains modified Copernicus Sentinel data. Weather by Open-Meteo.",
};
const TX: Record<Lang, Copy> = { en: TX_EN, ar: {
  nav: ["المنصة", "الأقمار", "الأجهزة", "الأسعار"], signin: "تسجيل الدخول", start: "ابدأ مجاناً", lang: "English",
  eyebrow: "الزراعة الدقيقة — من المدار إلى السطر",
  h1a: "كل حقل،", h1b: "تراه من الفضاء.",
  lead: "ذكاء الأقمار الصناعية وخرائط المعدل المتغير والآليات على خريطة واحدة هادئة — لمزارع تُدار بالبيانات.",
  seeAll: "استكشف المنصة",
  chips: [["NDVI", "0.74"], ["Sentinel-2", "10 م"]],
  marq: [["gis", "خريطة NDVI"], ["field", "حالة الحقل"], ["rx", "خرائط الوصفات"], ["yieldtab", "تحليل الإنتاجية"], ["report", "المناطق الإنتاجية"], ["irrigation", "الري"], ["fleet", "الأسطول مباشر"], ["analytics", "التحليلات"], ["field-dark", "المظهر الزجاجي الداكن"]],
  devEy: "نظام واحد", devT: "كل شاشة،", devT2: "الحقل نفسه.",
  devP: "مساحة العمل في المكتب هي نفسها في جيبك عند المحور — ويب وتابلت وجوال.",
  orbEy: "ذكاء الأقمار الصناعية", orbT: "مراقبة من", orbT2: "سبعمئة كيلومتر.",
  orbP: "كل مرور صافٍ لـ Sentinel-2 يتحول إلى خرائط ومنحنيات وتنبيهات للحقل — تلقائياً.",
  orbF: [["10 م", "للبكسل"], ["5 أيام", "تكرار المرور"], ["22", "مؤشراً"], ["تلقائي", "تنقية السحب"]],
  pins: ["العين · NDMI", "دلتا النيل · NDWI", "البنجاب · EVI", "الوادي الأوسط · NDRE", "البامبا · SAVI"],
  chEy: "المنصة", chT: "ستة تخصصات،", chT2: "خريطة واحدة.",
  chapters: [
    ["GIS", "كل مزرعة على خريطة واحدة", "الحقول والمناطق والآليات والملاحظات والصور كطبقات في مساحة عمل واحدة.", "gis"],
    ["ذكاء الأقمار الصناعية", "22 مؤشراً في كل مرور", "النمو والكلوروفيل والمياه والتربة — بعد تنقية السحب وعلى منحنى الموسم.", "field"],
    ["الزراعة الدقيقة", "معدلات تتبع الحقل", "المناطق الإنتاجية تصبح خرائط معدل متغير لشاشات John Deere وISOXML وShapefile.", "rx"],
    ["الذكاء الاصطناعي", "قرارات مع أسبابها", "حدود الحقول تلقائياً، وتقسيم مبني على البيانات، وتوصيات تشرح نفسها.", "report"],
    ["إنترنت الأشياء", "آليات ترسل بياناتها", "أجهزة Traccar وOsmAnd وJohn Deere وTrimble مباشرة على الخريطة نفسها.", "fleet"],
    ["ثلاثي الأبعاد والتوأم الرقمي", "نموذج حي لكل حقل", "المواسم والإنتاجية وميزان الماء والطبقات — ثنائي أو ثلاثي الأبعاد.", "yieldtab"],
  ] as [string, string, string, string][],
  drEy: "في الجو", drT: "الدرونز والآليات،", drT2: "في سجل واحد.",
  drP: "درونز الرش والرشاشات والجرارات تُتابع مباشرة، وكل مرور فوق الحقل يصبح عملية مسجلة مع تغطيتها.",
  drF: [["مباشر", "المواقع"], ["تلقائي", "جلسات العمل"], ["التغطية", "لكل مرور"]],
  priceEy: "الأسعار", priceT: "بسيطة، بالهكتار.", monthly: "شهري", yearly: "سنوي", popular: "الأكثر طلباً", free: "مجاني", perM: "/شهر", perY: "/سنة",
  credits: "رصيد / شهر", unlimited: "مساحة غير محدودة", choose: "اختر", priceErr: "الأسعار غير متاحة الآن.",
  ctaT: "حقولك تُصوَّر", ctaT2: "من الفضاء الآن.", ctaP: "ابدأ بقراءتها.",
  foot: "يحتوي على بيانات Copernicus Sentinel معدّلة. الطقس من Open-Meteo.",
} };

const FEATURES: Record<string, [string, string]> = {
  fields: ["Field management", "إدارة الحقول"], ndvi: ["NDVI monitoring", "مراقبة NDVI"], ndmi: ["Moisture (NDMI)", "الرطوبة (NDMI)"], ndwi: ["Water (NDWI)", "المياه (NDWI)"],
  timeseries: ["Season curves", "منحنيات الموسم"], mapswipe: ["Map compare", "مقارنة الخرائط"], zones: ["Productivity zones", "المناطق الإنتاجية"],
  prescriptions: ["Variable-rate maps", "خرائط المعدل المتغير"], sampling: ["Soil sampling", "عينات التربة"], trials: ["Field trials", "التجارب الحقلية"],
  weather: ["Weather", "الطقس"], notes: ["Scouting notes", "ملاحظات ميدانية"], operations: ["Operations", "العمليات"], reports: ["Reports", "التقارير"],
  advanced_indices: ["Advanced indices", "مؤشرات متقدمة"], insights: ["Decision support", "دعم القرار"], api: ["API access", "واجهة API"], priority_support: ["Priority support", "دعم مُقدَّم"],
};
const money = (c: number, cur: string, lang: Lang) => new Intl.NumberFormat(lang === "ar" ? "ar-AE" : "en", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(c / 100);

function Logo() {
  return (
    <a href="#top" className="logo" aria-label="AgroSyntra">
      <img className="mark" src={`${BASE}brand/agrosyntra-mark.svg`} alt="" width={32} height={32} />
      <img className="mark mark-w" src={`${BASE}brand/agrosyntra-mark-white.svg`} alt="" width={32} height={32} />
      <span dir="ltr">Agro<b>Syntra</b></span>
    </a>
  );
}

/** Mounts one of the lazy canvas scenes into a box. */
function Canvas({ load, className, deps = [] }: { load: () => Promise<(el: HTMLElement) => () => void>; className: string; deps?: unknown[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let off: (() => void) | undefined, alive = true;
    void load().then((mount) => { if (alive && ref.current) off = mount(ref.current); });
    return () => { alive = false; off?.(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className={className} />;
}

/** Cycles through a few real screens, cross-fading. */
function Screens({ shots, every = 4200, alt }: { shots: string[]; every?: number; alt: string }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => setI((v) => (v + 1) % shots.length), every);
    return () => window.clearInterval(id);
  }, [shots.length, every]);
  return <>{shots.map((s, k) => <img key={s} src={S(s)} alt={k === i ? alt : ""} loading="lazy" decoding="async" className={k === i ? "on" : ""} />)}</>;
}

/** iPhone-style frame: titanium edge, thin bezel, Dynamic Island, status bar, side buttons, home indicator. */
function IPhone({ dark }: { dark: boolean }) {
  const v = (n: string) => (dark ? `${n}-dark` : n);
  return (
    <div className="phone" aria-label="AgroSyntra on iPhone">
      <span className="ib ib-action" /><span className="ib ib-vol1" /><span className="ib ib-vol2" /><span className="ib ib-power" /><span className="ib ib-cam" />
      <div className="phone-glass">
        <div className="phone-screen">
          <div className="phone-status" aria-hidden="true">
            <b>9:41</b><span className="island" />
            <span className="sb-icons"><i className="sig"><em /><em /><em /><em /></i><i className="wifi" /><i className="bat"><em /></i></span>
          </div>
          <div className="glass-screen phone-view"><Screens key={String(dark)} shots={["mobile-field", "mobile-list", "mobile-fleet"].map(v)} every={3600} alt="AgroSyntra on a phone" /></div>
          <span className="home-ind" />
        </div>
      </div>
    </div>
  );
}

const PIN_LOC: [string, [number, number]][] = [
  ["alain", [24.2, 55.75]], ["nile", [30.8, 31.0]], ["punjab", [30.9, 75.8]], ["cvalley", [36.7, -119.8]], ["pampas", [-34.6, -60.9]],
];

/** The WebGL Earth (drag to turn) with the satellites, orbits and scan beams drawn around it. */
function Globe({ pins }: { pins: string[] }) {
  const markers = useMemo(() => PIN_LOC.map(([id, location], i) => ({ id, location, label: pins[i] })), [pins]);
  const arcs = useMemo(() => PIN_LOC.slice(1).map(([id, to]) => ({ id: `a-${id}`, from: PIN_LOC[0][1], to })), []);
  return (
    <div className="globe">
      <Suspense fallback={null}><CobeGlobe markers={markers} arcs={arcs} className="globe-earth" /></Suspense>
      <Canvas className="globe-orbits" load={() => import("./scene/orbitScene").then(({ mountOrbit }) => (el: HTMLElement) => mountOrbit(el, { bare: true, ratio: 0.34 }))} />
    </div>
  );
}

/** Laptop, tablet and phone in a 3D stage that tilts with the pointer and straightens as it scrolls in. */
function Devices({ t, dark }: { t: Copy; dark: boolean }) {
  const v = (n: string) => (dark ? `${n}-dark` : n);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const r = el.getBoundingClientRect(), vh = window.innerHeight;
        const p = Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.9)));
        el.style.setProperty("--p", p.toFixed(3));
      });
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", (((e.clientX - r.left) / r.width - 0.5) * 2).toFixed(3));
      el.style.setProperty("--my", (((e.clientY - r.top) / r.height - 0.5) * 2).toFixed(3));
    };
    const onLeave = () => { el.style.setProperty("--mx", "0"); el.style.setProperty("--my", "0"); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => { window.removeEventListener("scroll", onScroll); el.removeEventListener("pointermove", onMove); el.removeEventListener("pointerleave", onLeave); cancelAnimationFrame(raf); };
  }, []);
  return (
    <section id="devices" className="sec devices">
      <div className="sec-head reveal">
        <p className="eyebrow"><i />{t.devEy}</p>
        <h2>{t.devT} <em>{t.devT2}</em></h2>
        <p className="sec-lead">{t.devP}</p>
      </div>
      <div className="stage" ref={stage} dir="ltr">
        <div className="rig">
          <div className="tablet"><div className="glass-screen"><Screens key={String(dark)} shots={["tablet-analytics"].map(v)} alt="AgroSyntra on a tablet" /></div></div>
          <div className="laptop">
            <div className="lid"><div className="glass-screen"><Screens key={String(dark)} shots={["gis", "rx", "yieldtab", "irrigation"].map(v)} alt="AgroSyntra on a laptop" /></div></div>
            <div className="deck" />
          </div>
          <IPhone dark={dark} />
        </div>
      </div>
    </section>
  );
}

function Chapters({ t }: { t: Copy }) {
  const [on, setOn] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setOn(Number((e.target as HTMLElement).dataset.i)); }), { rootMargin: "-45% 0px -45% 0px" });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [t]);
  return (
    <section id="platform" className="sec chapters">
      <div className="sec-head reveal">
        <p className="eyebrow"><i />{t.chEy}</p>
        <h2>{t.chT} <em>{t.chT2}</em></h2>
      </div>
      <div className="ch-grid">
        <ol className="ch-list">
          {t.chapters.map(([tag, h, p, shot], i) => (
            <li key={tag} ref={(el) => { refs.current[i] = el; }} data-i={i} className={i === on ? "on" : ""}>
              <span className="ch-n">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <span className="ch-tag" dir="auto">{tag}</span>
                <h3>{h}</h3>
                <p>{p}</p>
                <img className="ch-inline" src={S(shot)} alt="" loading="lazy" decoding="async" />
              </div>
            </li>
          ))}
        </ol>
        <div className="ch-view">
          <div className="ch-frame glass">
            {t.chapters.map(([tag, , , shot], i) => <img key={tag} src={S(shot)} alt={i === on ? tag : ""} loading="lazy" decoding="async" className={i === on ? "on" : ""} />)}
            <span className="ch-badge glass" dir="auto">{t.chapters[on][0]}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function Pricing({ t, lang }: { t: Copy; lang: Lang }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [err, setErr] = useState(false);
  const [yearly, setYearly] = useState(false);
  useEffect(() => { fetch(`${API}/api/v1/plans`).then((r) => (r.ok ? r.json() : Promise.reject()))
      .catch(() => fetch(`${BASE}plans.json`).then((r) => (r.ok ? r.json() : Promise.reject()))) // static preview: last published plans
      .then(setPlans).catch(() => setErr(true)); }, []);
  return (
    <section id="pricing" className="sec">
      <div className="sec-head row-head reveal">
        <div><p className="eyebrow"><i />{t.priceEy}</p><h2>{t.priceT}</h2></div>
        <div className="toggle glass"><button aria-pressed={!yearly} onClick={() => setYearly(false)}>{t.monthly}</button><button aria-pressed={yearly} onClick={() => setYearly(true)}>{t.yearly} <em>−17%</em></button></div>
      </div>
      {err && <p className="muted center">{t.priceErr}</p>}
      {!plans && !err && <div className="plans">{[0, 1, 2, 3].map((i) => <div key={i} className="plan glass ghost" />)}</div>}
      {plans && (
        <div className="plans">
          {plans.map((p) => {
            const price = yearly ? p.price_yearly_cents : p.price_monthly_cents;
            const featured = p.code === "professional";
            return (
              <div key={p.id} className={`plan glass ${featured ? "featured" : ""}`}>
                <div className="plan-top"><h3>{p.name}</h3>{featured && <span className="tag">{t.popular}</span>}</div>
                <div className="price">{price === 0 ? t.free : money(price, p.currency, lang)}{price > 0 && <small>{yearly ? t.perY : t.perM}</small>}</div>
                <p className="plan-meta">{p.monthly_credits.toLocaleString()} {t.credits} · {p.limits.max_area_ha != null ? `${p.limits.max_area_ha.toLocaleString()} ha` : t.unlimited}</p>
                <a className={`btn ${featured ? "btn-pill" : "btn-glass"}`} href={`${APP}/register?plan=${p.code}`}>{price === 0 ? t.start : `${t.choose} ${p.name}`}</a>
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
  const [theme, setTheme] = useState<Theme>(() => { try { return (localStorage.getItem("ags.home.theme") as Theme) || "light"; } catch { return "light"; } });
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [onDark, setOnDark] = useState(false);
  const t = TX[lang];
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    try { localStorage.setItem("ags.lang", lang); } catch { /* storage blocked */ }
  }, [lang]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("ags.home.theme", theme); } catch { /* storage blocked */ }
  }, [theme]);
  useEffect(() => {
    // the header turns to night glass while it sits over the night band (satellites)
    const h = () => {
      setScrolled(window.scrollY > 8);
      const band = document.getElementById("orbit")?.getBoundingClientRect();
      setOnDark(Boolean(band && band.top < 40 && band.bottom > 40));
    };
    h();
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.12 });
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [lang]);
  const ids = ["platform", "orbit", "devices", "pricing"];
  const marq = [...t.marq, ...t.marq];

  return (
    <div id="top">
      <header className={`nav ${scrolled ? "scrolled" : ""} ${onDark ? "on-dark" : ""}`}>
        <Logo />
        <nav className={menu ? "open" : ""} onClick={() => setMenu(false)}>
          {t.nav.map((n, i) => <a key={n} href={`#${ids[i]}`}>{n}</a>)}
        </nav>
        <div className="nav-end">
          <button type="button" className="lang" onClick={() => setLang(lang === "ar" ? "en" : "ar")}>{t.lang}</button>
          <button type="button" className="icon-btn glass" aria-label="Theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
          <a href={`${APP}/login`} className="btn btn-glass sm hide-s">{t.signin}</a>
          <button className="icon-btn glass burger" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X size={16} /> : <Menu size={16} />}</button>
        </div>
      </header>

      <section className="hero">
        <Canvas key={`m-${theme}`} className="moon" deps={[theme]} load={() => import("./scene/treeScene").then(({ mountMoon }) => (el: HTMLElement) => mountMoon(el, { theme, y: window.innerWidth <= 720 ? 0.34 : window.innerWidth <= 1020 ? 0.36 : 0.47, r: 0.27, alpha: theme === "dark" ? 0.13 : 0.32 }))} />
        <div className="ghost-word" aria-hidden="true" dir="ltr">AgroSyntra</div>
        <Canvas key={theme} className="tree" deps={[theme]} load={() => import("./scene/treeScene").then(({ mountTree }) => (el: HTMLElement) => mountTree(el, { theme, moon: false }))} />
        <div className="chip glass c1" dir="ltr"><span>{t.chips[0][0]}</span><b>{t.chips[0][1]}</b><i className="up">▲</i></div>
        <div className="chip glass c2" dir="ltr"><span>{t.chips[1][0]}</span><b>{t.chips[1][1]}</b></div>
        <div className="hero-in">
          <div className="hero-copy">
            <p className="eyebrow"><i />{t.eyebrow}</p>
            <h1>{t.h1a}<br /><em>{t.h1b}</em></h1>
          </div>
          <div className="hero-side">
            <p>{t.lead}</p>
            <div className="cta">
              <a className="btn btn-pill" href={`${APP}/register`}>{t.start} <ArrowRight size={16} className="flip" /></a>
              <a className="link" href="#platform">{t.seeAll} <ArrowRight size={15} className="flip" /></a>
            </div>
          </div>
        </div>
      </section>

      <div className="marquee" dir="ltr" aria-label="AgroSyntra screens">
        <div className="track">
          {marq.map(([shot, cap], i) => (
            <figure key={i} className="card glass" aria-hidden={i >= t.marq.length}>
              <img src={S(shot)} alt={cap} loading="lazy" decoding="async" />
              <figcaption dir="auto">{cap}</figcaption>
            </figure>
          ))}
        </div>
      </div>

      <Devices t={t} dark={theme === "dark"} />

      <section id="orbit" className="sec orbit">
        <div className="orbit-in">
          <div className="orbit-copy reveal">
            <p className="eyebrow"><i />{t.orbEy}</p>
            <h2>{t.orbT} <em>{t.orbT2}</em></h2>
            <p className="sec-lead">{t.orbP}</p>
            <div className="facts">{t.orbF.map(([a, b]) => <div key={b} className="glass"><b>{a}</b><span>{b}</span></div>)}</div>
          </div>
          <Globe pins={t.pins} />
        </div>
      </section>

      <Chapters t={t} />

      <section className="sec drone">
        <div className="drone-in">
          <Canvas key={theme} className="survey glass" deps={[theme]} load={() => import("./scene/droneScene").then(({ mountDrone }) => (el: HTMLElement) => mountDrone(el, theme))} />
          <div className="drone-copy reveal">
            <p className="eyebrow"><i />{t.drEy}</p>
            <h2>{t.drT} <em>{t.drT2}</em></h2>
            <p className="sec-lead">{t.drP}</p>
            <div className="facts">{t.drF.map(([a, b]) => <div key={b} className="glass"><b>{a}</b><span>{b}</span></div>)}</div>
          </div>
        </div>
      </section>

      <Pricing t={t} lang={lang} />

      <section className="final">
        <div className="ghost-word sm" aria-hidden="true" dir="ltr">AgroSyntra</div>
        <div className="reveal">
          <h2>{t.ctaT}<br /><em>{t.ctaT2}</em></h2>
          <p>{t.ctaP}</p>
          <div className="cta center">
            <a className="btn btn-pill" href={`${APP}/register`}>{t.start} <ArrowRight size={16} className="flip" /></a>
            <a className="btn btn-glass" href={`${APP}/login`}>{t.signin} <ArrowUpRight size={15} /></a>
          </div>
        </div>
      </section>

      <footer className="footer">
        <Logo />
        <p>© {new Date().getFullYear()} AgroSyntra · {t.foot}</p>
      </footer>
    </div>
  );
}
