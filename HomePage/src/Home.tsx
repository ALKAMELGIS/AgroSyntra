import { ArrowRight, ArrowUpRight, Check, Menu, Moon, Sun, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { demoSrc, LiveScreen, useTour, type DemoStep } from "./live/LiveApp";
import type { DevicesController } from "./scene/devicesScene";

const CobeGlobe = lazy(() => import("./components/ui/cobe-globe").then((m) => ({ default: m.CobeGlobe })));

const API = ((import.meta.env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
const APP = ((import.meta.env.VITE_APP_URL as string | undefined) || "http://localhost:5173").replace(/\/$/, "");

type Lang = "en" | "ar";
type Theme = "light" | "dark";
type Copy = typeof TX_EN;
type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[] };

const BASE = import.meta.env.BASE_URL;
/** A tour step of the 3D devices: [screen, tab label, laptop chip, phone chip]. */
type Shot = [ShotId, string, string, string];
type ShotId = "home" | "map" | "report" | "rx" | "water" | "analytics";
/** What the phone shows beside each laptop screen (a phone and a laptop on the same farm, not the same page twice). */
const PHONE_OF: Record<ShotId, string> = { home: "map", map: "home", report: "map", rx: "analytics", water: "home", analytics: "analytics" };

const TX_EN = {
  nav: ["Platform", "Satellites", "Devices", "Pricing"], signin: "Sign in", start: "Start free", lang: "العربية",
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
  tour: [["map", "NDVI map"], ["status", "Field status"], ["report", "Productivity zones"], ["rx", "Prescription maps"], ["water", "Irrigation"], ["yield", "Yield analysis"], ["fleet", "Fleet live"], ["analytics", "Analytics"]] as [DemoStep, string][],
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
};
const TX: Record<Lang, Copy> = { en: TX_EN, ar: {
  nav: ["المنصة", "الأقمار", "الأجهزة", "الأسعار"], signin: "تسجيل الدخول", start: "ابدأ مجاناً", lang: "English",
  eyebrow: "الزراعة الدقيقة — من المدار إلى السطر",
  h1a: "كل حقل،", h1b: "تراه من الفضاء.",
  lead: "ذكاء الأقمار الصناعية وخرائط المعدل المتغير والآليات على خريطة واحدة هادئة — لمزارع تُدار بالبيانات.",
  seeAll: "استكشف المنصة",
  chips: [["NDVI", "0.74"], ["Sentinel-2", "10 م"]],
  devEy: "نظام واحد", devT: "كل شاشة،", devT2: "الحقل نفسه.",
  liveTag: "عرض حي", liveHint: "هذا هو التطبيق الحقيقي على بيانات تجريبية. جرّبه.",
  shotTag: "جولة في المنتج", shotHint: "شاشات ملتقطة من تطبيق AgroSyntra على بيانات تجريبية. اسحب لتدوير الأجهزة.", tryLive: "جرّب العرض الحي",
  shots: [["home", "لوحة التحكم", "المزرعة بلمحة", "NDVI مباشر · Pivot 1"], ["map", "خريطة NDVI", "Sentinel-2 L2A · ‏10 م", "لوحة المزرعة"],
    ["report", "المناطق الإنتاجية", "4 مواسم · 98% ثابتة", "NDVI 0.81 ▲ 0.07"], ["rx", "خرائط الوصفات", "معدل متغير · ISOXML", "تحليلات الموسم"],
    ["water", "الري", "ماء منطقة الجذور 28%", "طقس اليوم"], ["analytics", "التحليلات", "تركيب المحاصيل · 444 هكتار", "آخر NDVI لكل حقل"]] as Shot[],
  tour: [["map", "خريطة NDVI"], ["status", "حالة الحقل"], ["report", "المناطق الإنتاجية"], ["rx", "خرائط الوصفات"], ["water", "الري"], ["yield", "تحليل الإنتاجية"], ["fleet", "الأسطول مباشر"], ["analytics", "التحليلات"]] as [DemoStep, string][],
  strip: ["NDVI", "NDRE", "NDMI", "EVI", "SAVI", "Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp", "PDF · Word · Excel"],
  devP: "مساحة العمل في المكتب هي نفسها في جيبك عند المحور — ويب وتابلت وجوال.",
  orbEy: "ذكاء الأقمار الصناعية", orbT: "مراقبة من", orbT2: "سبعمئة كيلومتر.",
  orbP: "كل مرور صافٍ لـ Sentinel-2 يتحول إلى خرائط ومنحنيات وتنبيهات للحقل — تلقائياً.",
  orbF: [["10 م", "للبكسل"], ["5 أيام", "تكرار المرور"], ["22", "مؤشراً"], ["تلقائي", "تنقية السحب"]],
  pins: ["العين · NDMI", "دلتا النيل · NDWI", "البنجاب · EVI", "الوادي الأوسط · NDRE", "البامبا · SAVI"],
  chEy: "المنصة", chT: "ستة تخصصات،", chT2: "خريطة واحدة.",
  chapters: [
    ["GIS", "كل مزرعة على خريطة واحدة", "الحقول والمناطق والآليات والملاحظات والصور كطبقات في مساحة عمل واحدة.", "map"],
    ["ذكاء الأقمار الصناعية", "22 مؤشراً في كل مرور", "النمو والكلوروفيل والمياه والتربة — بعد تنقية السحب وعلى منحنى الموسم.", "status"],
    ["الزراعة الدقيقة", "معدلات تتبع الحقل", "المناطق الإنتاجية تصبح خرائط معدل متغير لشاشات John Deere وISOXML وShapefile.", "rx"],
    ["الذكاء الاصطناعي", "قرارات مع أسبابها", "حدود الحقول تلقائياً، وتقسيم مبني على البيانات، وتوصيات تشرح نفسها.", "report"],
    ["إنترنت الأشياء", "آليات ترسل بياناتها", "أجهزة Traccar وOsmAnd وJohn Deere وTrimble مباشرة على الخريطة نفسها.", "fleet"],
    ["ثلاثي الأبعاد والتوأم الرقمي", "نموذج حي لكل حقل", "المواسم والإنتاجية وميزان الماء والطبقات — ثنائي أو ثلاثي الأبعاد.", "yield"],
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

/** iPhone-style frame: titanium edge, thin bezel, Dynamic Island, status bar, side buttons, home indicator. */
function IPhone({ children }: { children: ReactNode }) {
  return (
    <div className="phone" aria-label="AgroSyntra on iPhone">
      <span className="ib ib-action" /><span className="ib ib-vol1" /><span className="ib ib-vol2" /><span className="ib ib-power" /><span className="ib ib-cam" />
      <div className="phone-glass">
        <div className="phone-screen">
          <div className="phone-status" aria-hidden="true">
            <b>9:41</b><span className="island" />
            <span className="sb-icons"><i className="sig"><em /><em /><em /><em /></i><i className="wifi" /><i className="bat"><em /></i></span>
          </div>
          <div className="glass-screen phone-view">{children}</div>
          <span className="home-ind" />
        </div>
      </div>
    </div>
  );
}

function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia?.(q).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

/** Holds a tour while someone is using a device, and lets it go a few seconds after they leave. */
function useHold() {
  const [hold, setHold] = useState(false);
  const t = useRef(0);
  const interact = (on: boolean) => { window.clearTimeout(t.current); if (on) setHold(true); else t.current = window.setTimeout(() => setHold(false), 5000); };
  return [hold, interact] as const;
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

/** A thin aluminium laptop and a titanium phone in 3D, showing screens captured from the app, stepped by the tour. */
function Devices({ t, theme, lang }: { t: Copy; theme: string; lang: string }) {
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<DevicesController | null>(null);
  const [hold, interact] = useHold();
  const [i, setI] = useTour(t.shots.map(([s]) => s as unknown as DemoStep), 5600, hold);
  const [failed, setFailed] = useState(false);
  const shotLang = lang === "ar" ? "ar" : "en";
  const shot = (k: number) => {
    const [id, , a, b] = t.shots[k];
    return { laptop: `${BASE}showcase/laptop-${shotLang}-${id}.webp`, phone: `${BASE}showcase/phone-${shotLang}-${PHONE_OF[id]}.webp`, chips: [a, b] as [string, string] };
  };
  useEffect(() => {
    let alive = true;
    void import("./scene/devicesScene").then(({ mountDevices }) => {
      if (!alive || !host.current) return;
      try { ctl.current = mountDevices(host.current, { theme: theme === "dark" ? "dark" : "light" }); ctl.current.show(shot(i)); }
      catch { setFailed(true); } // no WebGL: the screens are shown flat
    });
    return () => { alive = false; ctl.current?.dispose(); ctl.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ctl.current?.show(shot(i)); }, [i, shotLang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ctl.current?.setTheme(theme === "dark" ? "dark" : "light"); }, [theme]);
  const now = shot(i);
  return (
    <section id="devices" className="sec devices">
      <div className="sec-head reveal">
        <p className="eyebrow"><i />{t.devEy}</p>
        <h2>{t.devT} <em>{t.devT2}</em></h2>
        <p className="sec-lead">{t.devP}</p>
      </div>
      <div className="stage dv-stage" dir="ltr" onPointerEnter={() => interact(true)} onPointerLeave={() => interact(false)}>
        <div ref={host} className="dv-3d" role="img" aria-label={`${t.shots[i][1]} — AgroSyntra on a laptop and a phone`} />
        {failed && (
          <div className="dv-flat">
            <img src={now.laptop} alt={`${t.shots[i][1]} — AgroSyntra on a laptop`} className="dv-flat-l" />
            <img src={now.phone} alt={`${t.shots[i][1]} — AgroSyntra on a phone`} className="dv-flat-p" />
          </div>
        )}
        <div className="glow" aria-hidden="true" />
      </div>
      <div className="tour" role="tablist" aria-label={t.shotTag}>
        <span className="tour-live"><i />{t.shotTag}</span>
        {t.shots.map(([s, label], k) => (
          <button key={s} type="button" role="tab" aria-selected={k === i} className={k === i ? "on" : ""} onClick={() => { setI(k); interact(true); interact(false); }}>
            {label}{k === i && <span className="tour-bar" style={{ animationPlayState: hold ? "paused" : "running" }} />}
          </button>
        ))}
      </div>
      <p className="tour-hint">{t.shotHint} <a href={demoSrc(theme, lang)} target="_blank" rel="noopener">{t.tryLive} <ArrowUpRight size={14} aria-hidden /></a></p>
    </section>
  );
}

const CH_STEP: DemoStep[] = ["map", "status", "rx", "report", "fleet", "yield"];

/** The six capabilities; the device beside them shows each one live in the real app as you read. */
function Chapters({ t, theme, lang }: { t: Copy; theme: string; lang: string }) {
  const [on, setOn] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  const narrow = useMedia("(max-width: 1020px)");
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setOn(Number((e.target as HTMLElement).dataset.i)); }), { rootMargin: "-45% 0px -45% 0px" });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [t]);
  const screen = <LiveScreen device={narrow ? "phone" : "laptop"} step={CH_STEP[on]} theme={theme} lang={lang} label={t.chapters[on][0]} />;
  return (
    <section id="platform" className="sec chapters">
      <div className="sec-head reveal">
        <p className="eyebrow"><i />{t.chEy}</p>
        <h2>{t.chT} <em>{t.chT2}</em></h2>
      </div>
      <div className="ch-grid">
        <ol className="ch-list">
          {t.chapters.map(([tag, h, p], i) => (
            <li key={tag} ref={(el) => { refs.current[i] = el; }} data-i={i} className={i === on ? "on" : ""} onClick={() => setOn(i)}>
              <span className="ch-n">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <span className="ch-tag" dir="auto">{tag}</span>
                <h3>{h}</h3>
                <p>{p}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="ch-view">
          {narrow ? <div className="ch-phone"><IPhone>{screen}</IPhone></div> : (
            <div className="ch-frame glass">
              <div className="ch-screen">{screen}</div>
              
            </div>
          )}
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
        <Canvas key={`m-${theme}`} className="moon" deps={[theme]} load={() => import("./scene/treeScene").then(({ mountMoon }) => (el: HTMLElement) => mountMoon(el, { theme, y: window.innerWidth <= 720 ? 0.34 : window.innerWidth <= 1020 ? 0.36 : 0.47, r: window.innerWidth <= 720 ? 0.15 : 0.18, alpha: theme === "dark" ? 0.06 : 0.12 }))} />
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

      <div className="marquee" dir="ltr" aria-hidden="true">
        <div className="track">{[...t.strip, ...t.strip].map((x, i) => <span key={i} className="pill glass">{x}</span>)}</div>
      </div>

      <Devices t={t} theme={theme} lang={lang} />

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

      <Chapters t={t} theme={theme} lang={lang} />

      <section className="sec who">
        <div className="sec-head reveal"><p className="eyebrow"><i />{t.forEy}</p><h2>{t.forT} <em>{t.forT2}</em></h2></div>
        <div className="who-grid">
          {t.forWho.map(([h, items]) => (
            <div key={h} className="who-card glass">
              <h3>{h}</h3>
              <ul>{items.map((x) => <li key={x}><Check size={16} />{x}</li>)}</ul>
            </div>
          ))}
        </div>
      </section>

      <section className="sec how">
        <div className="sec-head reveal"><p className="eyebrow"><i />{t.howEy}</p><h2>{t.howT} <em>{t.howT2}</em></h2></div>
        <ol className="how-steps">
          {t.how.map(([h, p], i) => (
            <li key={h}><span className="how-n">{i + 1}</span><h3>{h}</h3><p>{p}</p></li>
          ))}
        </ol>
      </section>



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

      <section className="sec faq">
        <div className="sec-head reveal"><p className="eyebrow"><i />{t.faqEy}</p><h2>{t.faqT}</h2></div>
        <div className="faq-list">
          {t.faq.map(([q, a]) => (
            <details key={q} className="faq-item">
              <summary>{q}<span className="faq-plus" aria-hidden="true" /></summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>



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
