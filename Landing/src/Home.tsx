import { LEGAL_LINKS } from "./legal/docs";
import "./legal/legal.css";
import { Check, Menu, Moon, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { FaFacebookF, FaGithub, FaLinkedinIn, FaTwitter, FaWhatsapp } from "react-icons/fa";
import { demoSrc } from "./live/LiveApp";
import { StoryCards, StoryEnd, StoryHero, StoryPages, type StoryLinks } from "./story/Story";

/** Opened inside the App Store / Google Play app: no prices or plan sign-up there (store payment rules). */
const STORE_APP = (() => { try { return /AgroSyntra(Android|iOS)\//.test(navigator.userAgent); } catch { return false; } })();


const API = ((import.meta.env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
/** Social profiles: each link comes from the build's environment (VITE_SOCIAL_X, …); an icon without a link is shown but not clickable. */
const env = (k: string) => ((import.meta.env as Record<string, string | undefined>)[k] || "").trim();
const SOCIAL = [
  { label: "X (Twitter)", href: env("VITE_SOCIAL_X"), Icon: FaTwitter },
  { label: "Facebook", href: env("VITE_SOCIAL_FACEBOOK"), Icon: FaFacebookF },
  { label: "GitHub", href: env("VITE_SOCIAL_GITHUB"), Icon: FaGithub },
  { label: "WhatsApp", href: env("VITE_SOCIAL_WHATSAPP"), Icon: FaWhatsapp },
  { label: "LinkedIn", href: env("VITE_SOCIAL_LINKEDIN"), Icon: FaLinkedinIn },
];
const APP = ((import.meta.env.VITE_APP_URL as string | undefined) || "http://localhost:5173").replace(/\/$/, "");

type Lang = "en" | "ar";
type Theme = "light" | "dark";
type Copy = typeof TX_EN;
type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[] };

const BASE = import.meta.env.BASE_URL;
/** A tour step of the 3D devices: [screen, tab label, laptop chip, phone chip]. */
type Shot = [ShotId, string, string, string];
type ShotId = "home" | "map" | "report" | "rx" | "water" | "analytics";

const TX_EN = {
  nav: ["Satellite", "Irrigation", "Platform", "Pricing"], stripLabel: "Indices, data and integrations", signin: "Sign in", start: "Start free", lang: "العربية",
  eyebrow: "Precision agriculture — from orbit to row",
  h1a: "Every field,", h1b: "seen from space.",
  lead: "Satellite intelligence, variable-rate maps and machinery on one calm map — for farms that run on data.",
  seeAll: "Explore the platform",
  chips: [["NDVI", "0.74"], ["Sentinel-2", "10 m"]],
  devEy: "One system", devT: "Every screen,", devT2: "the same field.",
  liveTag: "Live demo", liveHint: "This is the real app on demo data. Try it.",
  shotTag: "Product tour", shotHint: "Screens captured from the AgroSyntra app on demo data. Drag to turn the devices.", tryLive: "Try the live demo",
  shots: [["home", "Dashboard", "Farm at a glance", "Live NDVI · Pivot 1"], ["map", "NDVI map", "Sentinel-2 L2A · 10 m", "Farm dashboard"],
    ["report", "Productivity zones", "4 seasons · 98% stable", "NDVI 0.81 ▲ 0.07"], ["rx", "Prescription maps", "Variable-rate · ISOXML", "Season analytics"],
    ["water", "Irrigation", "Root-zone water 28%", "Today's weather"], ["analytics", "Analytics", "Crop structure · 444 ha", "Latest NDVI by field"]] as Shot[],
  tour: [["map", "NDVI map"], ["status", "Field status"], ["report", "Productivity zones"], ["rx", "Prescription maps"], ["water", "Irrigation"], ["yield", "Yield analysis"], ["fleet", "Fleet live"], ["analytics", "Analytics"]] as [string, string][],
  strip: ["NDVI", "NDRE", "NDMI", "EVI", "SAVI", "Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp", "PDF · Word · Excel"],
  devP: "The workspace you use in the office is the one in your pocket on the pivot — web, tablet and phone.",
  orbEy: "Satellite intelligence", orbT: "Watching from", orbT2: "seven hundred kilometres up.",
  orbP: "Each clear Sentinel-2 pass becomes field-level maps, curves and alerts — automatically.",
  orbF: [["10 m", "per pixel"], ["5 days", "revisit"], ["22", "indices"], ["Auto", "cloud filter"]],
  pins: ["Al Ain · NDMI", "Nile Delta · NDWI", "Punjab · EVI", "Central Valley · NDRE", "Pampas · SAVI"],
  chEy: "The platform", chT: "Six disciplines,", chT2: "one map.",
  chapters: [
    ["GIS", "Every farm on one map", "Fields, zones, machines, notes and imagery as layers of one workspace.", "map"],
    ["Satellite Intelligence", "22 indices, every pass", "Vegetation, chlorophyll, water and soil — cloud-filtered and charted over the season.", "status"],
    ["Precision Agriculture", "Rates that follow the field", "Productivity zones turn into variable-rate maps for John Deere, ISOXML and Shapefile terminals.", "rx"],
    ["AI", "Decisions, explained", "Automatic field boundaries, data-driven zoning and advice that shows its reasons.", "report"],
    ["IoT", "Machines that report in", "Traccar, OsmAnd, John Deere and Trimble telemetry, live on the same map.", "fleet"],
    ["3D & Digital Twin", "A living model of each field", "Seasons, yield, water balance and layers — in 2D or 3D.", "yield"],
  ] as [string, string, string, string][],
  forEy: "Who it's for", forT: "Built for the people", forT2: "who run the season.",
  forWho: [
    ["Farm managers", ["Every field's condition on one map, every morning", "Variable-rate maps straight to the terminal", "Season and field reports in PDF, Word and Excel", "Alerts on WhatsApp for heat, frost and crop stress"]],
    ["Agronomists & consultants", ["22 indices, cloud-filtered, on a season curve", "Productivity zones from several seasons", "Soil sampling plans and scouting notes in the field", "Trials with treatment and control strips"]],
  ] as [string, string[]][],
  howEy: "How it works", howT: "From orbit", howT2: "to the row, in four steps.",
  how: [["Draw or import your fields", "Shapefile, GeoJSON or ISOXML boundaries, or trace them on the map."], ["Watch every pass", "New Sentinel-2 images arrive about every five days; cloudy pixels are filtered out."], ["Zone and prescribe", "Stable high and low zones become rate maps for seed, fertiliser and water."], ["Report and repeat", "Operations, yield and costs close the season and feed the next one."]] as [string, string][],
  faqEy: "Questions", faqT: "Good to know.",
  faq: [["Which satellites does it use?", "Sentinel-2 L2A from the Copernicus programme: 10 m pixels, a new pass about every five days. Sentinel Hub can be connected for faster rendering."], ["Does it work in Arabic?", "Yes. Every screen, report and WhatsApp alert is available in Arabic and English, right-to-left included."], ["Which machines and terminals?", "Prescriptions export as ISOXML, Shapefile, GeoJSON, CSV and GeoTIFF, and can be sent to John Deere Operations Center. Trackers connect through Traccar, OsmAnd, John Deere and Trimble."], ["Is there a mobile app?", "The web app works on any phone and tablet; the field app for Android and iOS shares the same account and data."], ["Who owns the data?", "You do. Each organisation's data is isolated, access is by role, and every admin change is audited."]] as [string, string][],
  drEy: "In the air", drT: "Drones and machines,", drT2: "on the same record.",
  drP: "Spray drones, sprayers and tractors are tracked live; every pass over a field becomes a logged operation with its coverage.",
  drF: [["Live", "positions"], ["Auto", "work sessions"], ["Coverage", "per pass"]],
  priceEy: "Pricing", priceT: "Simple, by the hectare.", monthly: "Monthly", yearly: "Yearly", popular: "Most popular", free: "Free", perM: "/month", perY: "/year",
  credits: "credits / month", unlimited: "unlimited ha", choose: "Choose", priceErr: "Live pricing is unavailable right now.",
  ctaT: "Your fields are already", ctaT2: "being photographed.", ctaP: "Start reading them.",
  foot: "Contains modified Copernicus Sentinel data. Weather by Open-Meteo.",
  footAbout: "Satellite intelligence, variable-rate maps and machinery on one map, for farms that run on data.",
  footPlatform: "Explore", footStart: "Get started", footLegal: "Legal",
};
const TX: Record<Lang, Copy> = { en: TX_EN, ar: {
  nav: ["الأقمار الصناعية", "الري", "المنصة", "الأسعار"], stripLabel: "المؤشرات ومصادر البيانات والتكاملات", signin: "تسجيل الدخول", start: "ابدأ مجاناً", lang: "English",
  eyebrow: "زراعة دقيقة، من المدار إلى الحقل",
  h1a: "حقولك كلها،", h1b: "تراها من الفضاء.",
  lead: "صور الأقمار الصناعية، وخرائط التسميد بالمعدل المتغير، ومتابعة الآليات — كلها على خريطة واحدة واضحة، لمزارع تتخذ قرارها بالأرقام.",
  seeAll: "تعرّف على المنصة",
  chips: [["NDVI", "0.74"], ["Sentinel-2", "10 م"]],
  devEy: "منصة واحدة", devT: "من المكتب إلى المحور،", devT2: "حقلك بين يديك.",
  liveTag: "عرض حي", liveHint: "هذا هو التطبيق الحقيقي على بيانات تجريبية. جرّبه.",
  shotTag: "جولة في المنصة", shotHint: "شاشات حقيقية من AgroSyntra ببيانات تجريبية. اسحب لتدوير الأجهزة.", tryLive: "جرّب النسخة الحية",
  shots: [["home", "لوحة التحكم", "المزرعة في لمحة", "NDVI لحظي · Pivot 1"], ["map", "خريطة NDVI", "Sentinel-2 · دقة 10 م", "ملخص المزرعة"],
    ["report", "المناطق الإنتاجية", "4 مواسم · ثبات 98%", "NDVI 0.81 ▲ 0.07"], ["rx", "التسميد المتغير", "معدل متغير · ISOXML", "تحليلات الموسم"],
    ["water", "الري", "رطوبة منطقة الجذور 28%", "طقس اليوم"], ["analytics", "التحليلات", "تركيبة المحاصيل · 444 هكتار", "آخر NDVI لكل حقل"]] as Shot[],
  tour: [["map", "خريطة NDVI"], ["status", "حالة الحقل"], ["report", "المناطق الإنتاجية"], ["rx", "التسميد المتغير"], ["water", "الري"], ["yield", "تحليل الإنتاجية"], ["fleet", "الأسطول لحظياً"], ["analytics", "التحليلات"]] as [string, string][],
  strip: ["NDVI", "NDRE", "NDMI", "EVI", "SAVI", "Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp", "PDF · Word · Excel"],
  devP: "ما تراه على شاشة المكتب تجده في جيبك وأنت عند المحور — على الويب والتابلت والجوال.",
  orbEy: "ذكاء الأقمار الصناعية", orbT: "مراقبة من", orbT2: "سبعمئة كيلومتر.",
  orbP: "كل مرور صافٍ لـ Sentinel-2 يتحول إلى خرائط ومنحنيات وتنبيهات للحقل — تلقائياً.",
  orbF: [["10 م", "للبكسل"], ["5 أيام", "تكرار المرور"], ["22", "مؤشراً"], ["تلقائي", "تنقية السحب"]],
  pins: ["العين · NDMI", "دلتا النيل · NDWI", "البنجاب · EVI", "الوادي الأوسط · NDRE", "البامبا · SAVI"],
  chEy: "المنصة", chT: "ست قدرات،", chT2: "على خريطة واحدة.",
  chapters: [
    ["نظم المعلومات الجغرافية", "مزرعتك كاملة على خريطة واحدة", "الحقول والمناطق والآليات والملاحظات والصور، طبقات مرتبة في مساحة عمل واحدة.", "map"],
    ["الاستشعار عن بُعد", "22 مؤشراً مع كل مرور للقمر", "النمو والكلوروفيل والمياه والتربة — بعد استبعاد الغيوم، ومرسومة على منحنى الموسم.", "status"],
    ["الزراعة الدقيقة", "الكمية المناسبة لكل جزء من الحقل", "تتحول المناطق الإنتاجية إلى خرائط معدل متغير جاهزة لشاشات John Deere، وبصيغتي ISOXML وShapefile.", "rx"],
    ["الذكاء الاصطناعي", "توصيات تشرح أسبابها", "رسم حدود الحقول تلقائياً، وتقسيم مبني على البيانات، وتوصيات تعرف دائماً لماذا صدرت.", "report"],
    ["إنترنت الأشياء", "آلياتك تتحدث إليك", "أجهزة التتبع من Traccar وOsmAnd وJohn Deere وTrimble تظهر لحظياً على الخريطة نفسها.", "fleet"],
    ["التوأم الرقمي", "نسخة حية من كل حقل", "المواسم والإنتاجية وميزان المياه والطبقات، بعرض ثنائي أو ثلاثي الأبعاد.", "yield"],
  ] as [string, string, string, string][],
  forEy: "لمن صُمم", forT: "صُمم لمن", forT2: "يدير الموسم.",
  forWho: [
    ["مديرو المزارع", ["حالة كل حقل على خريطة واحدة كل صباح", "خرائط المعدل المتغير مباشرة إلى شاشة الآلة", "تقارير الموسم والحقل بصيغ PDF وWord وExcel", "تنبيهات واتساب للحر والصقيع وإجهاد المحصول"]],
    ["المهندسون الزراعيون والمستشارون", ["22 مؤشراً بعد تنقية السحب على منحنى الموسم", "مناطق إنتاجية من عدة مواسم", "خطط أخذ عينات التربة وملاحظات ميدانية", "تجارب بشرائح معاملة ومقارنة"]],
  ] as [string, string[]][],
  howEy: "كيف يعمل", howT: "من المدار", howT2: "إلى السطر، في أربع خطوات.",
  how: [["ارسم حقولك أو استوردها", "حدود Shapefile أو GeoJSON أو ISOXML، أو ارسمها على الخريطة."], ["تابع كل مرور", "صور Sentinel-2 جديدة كل خمسة أيام تقريباً، مع حذف البكسلات الغائمة."], ["قسّم واكتب الوصفة", "المناطق الثابتة القوية والضعيفة تصبح خرائط معدل للبذور والسماد والماء."], ["قدّم التقرير وكرّر", "العمليات والإنتاجية والتكاليف تُغلق الموسم وتغذي الموسم التالي."]] as [string, string][],
  faqEy: "أسئلة", faqT: "معلومات مفيدة.",
  faq: [["أي أقمار صناعية يستخدم؟", "Sentinel-2 L2A من برنامج Copernicus: بكسل 10 م ومرور جديد كل خمسة أيام تقريباً. ويمكن ربط Sentinel Hub لعرض أسرع."], ["هل يعمل بالعربية؟", "نعم. كل شاشة وتقرير وتنبيه واتساب متاح بالعربية والإنجليزية، مع الاتجاه من اليمين لليسار."], ["ما الآليات والشاشات المدعومة؟", "تُصدَّر الوصفات بصيغ ISOXML وShapefile وGeoJSON وCSV وGeoTIFF، ويمكن إرسالها إلى John Deere Operations Center. وتتصل أجهزة التتبع عبر Traccar وOsmAnd وJohn Deere وTrimble."], ["هل يوجد تطبيق جوال؟", "تطبيق الويب يعمل على أي هاتف وتابلت، وتطبيق الحقل لأندرويد وiOS يستخدم الحساب والبيانات نفسها."], ["من يملك البيانات؟", "أنت. بيانات كل مؤسسة معزولة، والوصول حسب الدور، وكل تغيير إداري مسجّل."]] as [string, string][],
  drEy: "في الجو", drT: "الدرونز والآليات،", drT2: "في سجل واحد.",
  drP: "درونز الرش والرشاشات والجرارات تُتابع مباشرة، وكل مرور فوق الحقل يصبح عملية مسجلة مع تغطيتها.",
  drF: [["مباشر", "المواقع"], ["تلقائي", "جلسات العمل"], ["التغطية", "لكل مرور"]],
  priceEy: "الأسعار", priceT: "أسعار واضحة، حسب مساحتك.", monthly: "شهري", yearly: "سنوي", popular: "الأكثر اختياراً", free: "مجاناً", perM: "شهرياً", perY: "سنوياً",
  credits: "رصيد شهرياً", unlimited: "مساحة غير محدودة", choose: "اشترك في", priceErr: "تعذّر عرض الأسعار حالياً.",
  ctaT: "حقولك تُصوَّر", ctaT2: "من الفضاء الآن.", ctaP: "ابدأ بقراءتها.",
  foot: "يتضمن بيانات معدّلة من Copernicus Sentinel، وبيانات الطقس من Open-Meteo.",
  footAbout: "صور الأقمار الصناعية وخرائط التسميد بالمعدل المتغير ومتابعة الآليات على خريطة واحدة، لمزارع تتخذ قرارها بالأرقام.",
  footPlatform: "تصفّح", footStart: "ابدأ", footLegal: "قانوني",
} };

const FEATURES: Record<string, [string, string]> = {
  fields: ["Field management", "إدارة الحقول"], ndvi: ["NDVI monitoring", "متابعة NDVI"], ndmi: ["Moisture (NDMI)", "رطوبة النبات (NDMI)"], ndwi: ["Water (NDWI)", "المياه السطحية (NDWI)"],
  timeseries: ["Season curves", "منحنيات الموسم"], mapswipe: ["Map compare", "مقارنة الخرائط"], zones: ["Productivity zones", "المناطق الإنتاجية"],
  prescriptions: ["Variable-rate maps", "خرائط المعدل المتغير"], sampling: ["Soil sampling", "تخطيط عينات التربة"], trials: ["Field trials", "التجارب الحقلية"],
  weather: ["Weather", "توقعات الطقس"], notes: ["Scouting notes", "ملاحظات الكشف الميداني"], operations: ["Operations", "إدارة العمليات"], reports: ["Reports", "التقارير"],
  advanced_indices: ["Advanced indices", "مؤشرات متقدمة"], insights: ["Decision support", "دعم القرار"], api: ["API access", "الربط عبر API"], priority_support: ["Priority support", "دعم فني بأولوية"],
};
/** Plan names as an Arabic reader expects them. */
const PLAN_AR: Record<string, string> = { free: "المجانية", basic: "الأساسية", professional: "الاحترافية", enterprise: "المؤسسات" };
const PLAN_AR_FULL: Record<string, string> = { free: "الباقة المجانية", basic: "الباقة الأساسية", professional: "الباقة الاحترافية", enterprise: "باقة المؤسسات" };
const money = (c: number, cur: string, _lang: Lang) => new Intl.NumberFormat("en", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(c / 100);

function Logo() {
  return (
    <a href="#top" className="logo" aria-label="AgroSyntra">
      <img className="mark" src={`${BASE}brand/agrosyntra-mark.svg`} alt="" width={32} height={32} />
      <img className="mark mark-w" src={`${BASE}brand/agrosyntra-mark-white.svg`} alt="" width={32} height={32} />
      <span dir="ltr">Agro<b>Syntra</b></span>
    </a>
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
        <div><p className="eyebrow">{t.priceEy}</p><h2>{t.priceT}</h2></div>
        <div className="toggle glass"><button aria-pressed={!yearly} onClick={() => setYearly(false)}>{t.monthly}</button><button aria-pressed={yearly} onClick={() => setYearly(true)}>{t.yearly} <em>−17%</em></button></div>
      </div>
      {err && <p className="muted center">{t.priceErr}</p>}
      {!plans && !err && <div className="plans">{[0, 1, 2, 3].map((i) => <div key={i} className="plan glass ghost" />)}</div>}
      {plans && (
        <div className="plans">
          {plans.map((p) => {
            const price = yearly ? p.price_yearly_cents : p.price_monthly_cents;
            const featured = p.code === "professional";
            const name = lang === "ar" ? PLAN_AR[p.code] ?? p.name : p.name;
            return (
              <div key={p.id} className={`plan glass ${featured ? "featured" : ""}`}>
                <div className="plan-top"><h3>{name}</h3>{featured && <span className="tag">{t.popular}</span>}</div>
                <div className="price">{price === 0 ? t.free : <bdi dir="ltr">{money(price, p.currency, lang)}</bdi>}{price > 0 && <small>{yearly ? t.perY : t.perM}</small>}</div>
                <p className="plan-meta">{p.monthly_credits.toLocaleString("en")} {t.credits} · {p.limits.max_area_ha != null ? `${p.limits.max_area_ha.toLocaleString("en")} ${lang === "ar" ? "هكتار" : "ha"}` : t.unlimited}</p>
                <a className={`btn ${featured ? "btn-pill" : "btn-glass"}`} href={`${APP}/register?plan=${p.code}`}>{price === 0 ? t.start : `${t.choose} ${lang === "ar" ? PLAN_AR_FULL[p.code] ?? name : name}`}</a>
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
    const h = () => setScrolled(window.scrollY > 8);
    h();
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.12 });
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [lang]);
  const ids = ["satellite", "water", "platform", "pricing"];
  const links: StoryLinks = { start: `${APP}/register`, demo: demoSrc(theme, lang), pricing: "#pricing" };

  return (
    <div id="top">
      <header className={`nav ${scrolled ? "scrolled" : "on-dark"}`}>
        <Logo />
        <nav className={menu ? "open" : ""} onClick={() => setMenu(false)}>
          {t.nav.map((n, i) => (STORE_APP && ids[i] === "pricing" ? null : <a key={n} href={`#${ids[i]}`}>{n}</a>))}
        </nav>
        <div className="nav-end">
          <button type="button" className="lang" onClick={() => setLang(lang === "ar" ? "en" : "ar")}>{t.lang}</button>
          <button type="button" className="icon-btn glass" aria-label="Theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
          <a href={`${APP}/login`} className="btn btn-glass sm hide-s">{t.signin}</a>
          <button className="icon-btn glass burger" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X size={16} /> : <Menu size={16} />}</button>
        </div>
      </header>

      <StoryHero lang={lang} links={links} />
      <StoryPages lang={lang} links={links} />
      <StoryCards lang={lang} start={links.start} />

      {!STORE_APP && <Pricing t={t} lang={lang} />}

      <StoryEnd lang={lang} links={links} />

      <footer className="footer">
        <div className="footer-top">
          <div className="footer-brand">
            <Logo />
            <p>{t.footAbout}</p>
            <ul className="footer-social" aria-label={lang === "ar" ? "حساباتنا" : "Follow AgroSyntra"}>
              {SOCIAL.map(({ label, href, Icon }) => (
                <li key={label}>
                  {href
                    ? <a href={href} target="_blank" rel="noopener" aria-label={label} title={label}><Icon aria-hidden /></a>
                    : <span role="link" aria-disabled="true" aria-label={label} title={label}><Icon aria-hidden /></span>}
                </li>
              ))}
            </ul>
          </div>
          <div className="footer-cols">
            <nav aria-label={t.footPlatform}>
              <h3>{t.footPlatform}</h3>
              <ul>
                {t.nav.map((n, i) => (STORE_APP && ids[i] === "pricing" ? null : <li key={n}><a href={`#${ids[i]}`}>{n}</a></li>))}
              </ul>
            </nav>
            <nav aria-label={t.footStart}>
              <h3>{t.footStart}</h3>
              <ul>
                <li><a href={`${APP}/register`}>{t.start}</a></li>
                <li><a href={`${APP}/login`}>{t.signin}</a></li>
                <li><a href={demoSrc(theme, lang)} target="_blank" rel="noopener">{t.tryLive}</a></li>
              </ul>
            </nav>
            <nav aria-label={lang === "ar" ? "الصفحات القانونية" : "Legal pages"}>
              <h3>{t.footLegal}</h3>
              <ul>
                {LEGAL_LINKS[lang].map(([k, label]) => <li key={k}><a href={`${import.meta.env.BASE_URL}${k}`}>{label}</a></li>)}
              </ul>
            </nav>
          </div>
        </div>
        <div className="footer-bottom">
          <p>© {new Date().getFullYear()} AgroSyntra</p>
          <p>{t.foot}</p>
        </div>
      </footer>
    </div>
  );
}
