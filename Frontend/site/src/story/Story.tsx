import { useAfterFirstView } from "../motion/useAfterFirstView";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type React from "react";
import { PivotScene, type SceneLayer } from "./PivotScene";
import { FARM, type Pivot } from "./farm";
import { cover, startBloom } from "../motion/bloomMotion";
import "./story.css";
import "./light.css";

export type Lang = "en" | "ar" | "fr" | "sr";

/* The landing as one story about one branch, after the "spotlight reveal" hero: two photos of the same branch lie on
   top of each other, framed the same, and a radial mask on the upper one is a lamp. Only the mask moves (CSS
   variables written to the node, no React state per frame). Until someone moves, the lamp wanders along the branch
   on its own path; after the first touch it follows the pointer. Under reduced motion it rests on the flowers.

   The headline's ending turns every few seconds (before it shows · weakens · dries · harvest) and the lamp shows
   the matching reading on the branch: NDVI, NDMI, productivity zones. Those colours are worked out from the photo's
   own greenness (scripts/story-layers.py): they show the idea, they are not a measurement. */

const BASE = process.env.AGS_BASE_URL;
const PIVOT_WORD: Record<Lang, string> = { en: "Pivot", ar: "محور", fr: "Pivot", sr: "Pivot" };
const HA: Record<Lang, string> = { en: "ha", ar: "هكتار", fr: "ha", sr: "ha" };
/** The chip on a named pivot: its own reading of the card's index (zones: its size, five zones each). */
function pivotLabel(layer: string, p: Pivot, lang: Lang) {
  const n = `${PIVOT_WORD[lang]} ${p.name.split(" ")[1]}`;
  if (layer === "ndvi") return `${n} · NDVI ${p.ndvi.toFixed(2)}`;
  if (layer === "ndmi") return `${n} · NDMI ${p.ndmi.toFixed(2)}`;
  if (layer === "ndre") return `${n} · NDRE ${p.ndre.toFixed(2)}`;
  if (layer === "heat" && p.lst != null) return `${n} · ${p.lst.toFixed(1)} °C`;
  return `${n} · ${p.ha} ${HA[lang]}`;
}
const img = (n: string) => `${BASE}story/${n}.webp`;
type Pt = [number, number];
const RATIO = 1400 / 791;
/* The upper side of the branch, where the moss and flowers are, measured on the photo (0–1), lower left to upper right. */
const BRANCH: Pt[] = [[0.16, 0.78], [0.3, 0.67], [0.42, 0.56], [0.52, 0.44], [0.62, 0.34], [0.74, 0.31], [0.86, 0.26]];
const REST: Pt = [0.58, 0.37];
const branchY = (x: number) => {
  if (x <= BRANCH[0][0]) return BRANCH[0][1];
  for (let i = 1; i < BRANCH.length; i++) {
    const [x1, y1] = BRANCH[i];
    if (x <= x1) { const [x0, y0] = BRANCH[i - 1]; return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  }
  return BRANCH[BRANCH.length - 1][1];
};
const reducedMotion = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };

/** A reading under the lamp: the grid of the layer (64 × 36, 0–254, 255 = no plant) and how to word it. */

/** A stage picture; the flowering branch comes alive (its flowers grow, sway and shed petals) while its scene is shown. */
function Pic({ src, className, lazy, live }: { src: string; className: string; lazy: boolean; live: boolean }) {
  const go = useAfterFirstView(lazy);
  const cv = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const m = /\/story\/(bloom(-l)?)\.webp$/.exec(src);
  useEffect(() => {
    if (!m || !live || !cv.current) return;
    const dir = src.slice(0, src.lastIndexOf("/") + 1), v = m[1];
    const stop = startBloom(cv.current, { bare: `${dir}${v}-bare.webp`, atlas: `${dir}${v}-flowers.webp`, meta: `${dir}bloom-flowers.json` },
      { fit: cover, onReady: () => setReady(true) });
    return () => { stop(); setReady(false); };
  }, [src, live]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <img className={className} src={go ? src : undefined} alt="" draggable={false} loading={lazy ? "lazy" : undefined} style={ready && live ? { visibility: "hidden" } : undefined} />
      {m && live && <canvas ref={cv} className={className} aria-hidden />}
    </>
  );
}

function Lamp({ base, top, phase = 0, className = "", scenes, scene = 0, children }: { base: string; top: string; phase?: number; className?: string; scenes?: [string, string][]; scene?: number; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const el: HTMLDivElement = node;
    const reduced = reducedMotion();
    if (reduced) el.style.setProperty("--r", "390px"); // the lamp stays fully open when motion is reduced
    let w = el.clientWidth, h = el.clientHeight, raf = 0, on = false, t0 = 0, grabbed = false;
    const target = { x: REST[0], y: REST[1] }, cur = { x: REST[0], y: REST[1] };
    const ro = new ResizeObserver(([e]) => { w = e.contentRect.width; h = e.contentRect.height; });
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => { on = e.isIntersecting; if (on && !raf) raf = requestAnimationFrame(frame); }, { threshold: 0.04 });
    io.observe(el);
    // object-cover, centred: where the photo is on the stage
    const cover = () => { const sw = Math.max(w, h * RATIO), sh = sw / RATIO; return { sw, sh, ox: (w - sw) / 2, oy: (h - sh) / 2 }; };
    function frame(t: number) {
      raf = 0;
      if (!on || !w || !h) return;
      if (!t0) t0 = t;
      const { sw, sh, ox, oy } = cover();
      const toStage = (xi: number, yi: number) => ({ x: (ox + xi * sw) / w, y: (oy + yi * sh) / h });
      const run = reduced ? 1 : Math.max(0, Math.min(1, (t - t0 - 250) / 1600));
      const e = 1 - Math.pow(1 - run, 3);
      const full = Math.max(170, Math.min(400, w * 0.27));
      if (reduced && !grabbed) { const r = toStage(...REST); target.x = r.x; target.y = r.y; }
      else if (!grabbed) {
        // along the part of the branch that is in view; upright, only its upper part (the text lies on the lower)
        const from = Math.max(h > w ? 0.5 : 0.22, -ox / sw + 0.06), to = Math.min(0.78, (w - ox) / sw - 0.06);
        const tt = t + phase * 9000;
        const xi = from + (to - from) * (0.5 + 0.5 * Math.sin(tt / 5200));
        const p = toStage(xi, branchY(xi) + Math.sin(tt / 2300) * 0.05);
        target.x = -0.08 + (p.x + 0.08) * e; target.y = 0.6 + (p.y - 0.6) * e;
      }
      const k = (reduced && !grabbed) || run < 1 ? 1 : 0.075;
      cur.x += (target.x - cur.x) * k; cur.y += (target.y - cur.y) * k;
      el.style.setProperty("--sx", `${(cur.x * 100).toFixed(2)}%`);
      el.style.setProperty("--sy", `${(cur.y * 100).toFixed(2)}%`);
      el.style.setProperty("--r", `${(full * e).toFixed(1)}px`);
      if (!reduced || grabbed) raf = requestAnimationFrame(frame);
    }
    const lead = (x: number, y: number) => {
      if (reduced) return;
      const r = el.getBoundingClientRect();
      const sc = el.querySelector(".lamp-scene"), flip = !!sc && new DOMMatrix(getComputedStyle(sc).transform).a < 0;
      grabbed = true; target.x = flip ? (r.right - x) / r.width : (x - r.left) / r.width; target.y = (y - r.top) / r.height;
      if (!raf && on) raf = requestAnimationFrame(frame);
    };
    const pm = (e: PointerEvent) => { if (!(e.target as Element).closest("a,button")) lead(e.clientX, e.clientY); };
    const tm = (e: TouchEvent) => { const p = e.touches[0]; if (p) lead(p.clientX, p.clientY); };
    el.addEventListener("pointermove", pm);
    el.addEventListener("touchmove", tm, { passive: true });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); el.removeEventListener("pointermove", pm); el.removeEventListener("touchmove", tm); };
  }, [phase]);
  return (
    <div ref={stage} className={`lamp ${className}`} style={{ "--sx": `${REST[0] * 100}%`, "--sy": `${REST[1] * 100}%`, "--r": "0px" } as CSSProperties}>
      {(scenes ?? [[base, top]]).map(([b, tp], i) => (
        <div key={i} className={`lamp-scene${i === scene ? " on" : ""}`} aria-hidden>
          <Pic className={`lamp-img${b === tp ? " lamp-dim" : ""}`} src={b} lazy={!!i} live={i === scene} />
          <Pic className="lamp-img lamp-top" src={tp} lazy={!!i} live={i === scene} />
        </div>
      ))}
      <div className="lamp-glow" aria-hidden />
      <div className="lamp-shade" aria-hidden />
      {children}
    </div>
  );
}

/** Words rise one by one out of their own crop. */
function Rise({ lines, dim }: { lines: string[]; dim?: number }) {
  let n = 0;
  return (
    <>
      {lines.map((line, z) => (
        <span key={z} className={`rise-line${dim === z ? " dim" : ""}`}>
          {z > 0 && " "}
          {line.split(" ").map((word, i) => <span key={i}>{i > 0 && " "}<span className="rise-w"><span style={{ animationDelay: `${0.22 + (n++) * 0.06}s` }}>{word}</span></span></span>)}
        </span>
      ))}
    </>
  );
}

type Btn = { href: string; label: string; ext?: boolean };
function Buttons({ primary, secondary }: { primary: Btn; secondary?: Btn }) {
  return (
    <div className="sbtns">
      <a className="sbtn fill" href={primary.href} {...(primary.ext ? { target: "_blank", rel: "noopener" } : {})}>{primary.label}</a>
      {secondary && <a className="sbtn line" href={secondary.href} {...(secondary.ext ? { target: "_blank", rel: "noopener" } : {})}>{secondary.label}<svg className="sbtn-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg></a>}
    </div>
  );
}

export type StoryLinks = { start: string; demo: string; pricing: string };

const TX = {
  en: {
    eyebrow: "Precision agriculture, from orbit to row",
    slogans: [["From space to field,", "smarter farming decisions."], ["Know your land, watch your crop,", "grow your yield."], ["Smart farming starts", "with the right information."], ["We turn data into decisions,", "and decisions into yield."], ["See what your crops need", "before problems appear."], ["The future of farming", "starts with data."]] as [string, string][], h1: ["See what grows", "before it shows."], ends: ["before it shows.", "before it weakens.", "before it dries.", "before harvest."], stats: [["22", "indices from Sentinel-2", "Sentinel-2 indices"], ["3–5 days", "between Sentinel-2 passes", "Sentinel-2 passes"], ["10 – 5 – 2.5 m", "image resolution"]] as [string, string, string?][],
    lead: "Satellite intelligence, variable-rate maps and machinery on one calm map. Where the light falls, the field comes back to life: every pass shows what is growing and what needs you first.",
    start: "Start free", demo: "Try the live demo",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    note: "Real readings: farms near Basaita, Al Jouf, from one Sentinel-2 pass; surface temperature from Landsat.",
    cardsEy: "The platform", cardsH: ["What AgroSyntra", "reads in your fields."], cardsP: "Pick a reading. Every card shows the same 25 pivots in Al Jouf, read from one real satellite pass; in the app it is drawn on your fields after every clear pass.",
    cardsCta: "See it on your field", under: "Layer",
    cards: [
      { name: "Map", ix: "GIS", layer: "map", title: "Every farm on one map", what: "Fields, zones, machines and notes as layers of one map.", key: null, does: ["Draw or import field boundaries", "Machines and notes on the same map", "Shapefile, GeoJSON and ISOXML"] },
      { name: "Vigour", ix: "NDVI", layer: "ndvi", title: "How green and dense the crop is", what: "Red is weak, green is strong. A new map after every clear pass.", key: ["Weak", "Strong"], does: ["Spot weak patches early", "Compare two dates side by side", "A season curve for every field"] },
      { name: "Zones", ix: "Zones", layer: "zones", title: "Where the field gives more, or less", what: "Stable high and low zones from several seasons.", key: ["Low", "High"], does: ["Three zone classes per field", "Rate maps for seed, fertiliser and water", "Sent to John Deere and ISOXML terminals"] },
      { name: "Chlorophyll", ix: "NDRE", layer: "ndre", title: "How well the crop is fed", what: "A red-edge reading for nitrogen, later in the season.", key: ["Low", "High"], does: ["Find hungry areas", "Time the top dressing", "Reads dense canopies"] },
      { name: "Water", ix: "NDMI", layer: "ndmi", title: "How much water the plants hold", what: "Brown is dry, teal is wet, with a daily soil-water balance behind it.", key: ["Dry", "Wet"], does: ["When and how much to irrigate", "Root-zone water for each field", "Alerts before stress"] },
      { name: "Heat", ix: "Heat", layer: "heat", title: "Where the canopy runs hot", what: "Surface temperature from Landsat; heat and frost risk from the weather, field by field.", key: ["Cool", "Hot"], does: ["Heat and frost alerts on WhatsApp", "Spray windows", "A season you can read in reports"] },
    ],
    endH: ["Your fields are already", "being photographed."], endP: "Start reading them.",
  },
  ar: {
    eyebrow: "الزراعة الدقيقة، من المدار إلى خط الزراعة",
    slogans: [["من الفضاء إلى الحقل،", "قرارات زراعية أكثر ذكاءً."], ["افهم أرضك، راقب محصولك،", "وطوّر إنتاجك."], ["الزراعة الذكية تبدأ", "بالمعلومة الصحيحة."], ["نحوّل البيانات إلى قرارات،", "والقرارات إلى إنتاج."], ["اكتشف احتياجات محاصيلك", "قبل ظهور المشكلات."], ["مستقبل الزراعة", "يبدأ من البيانات."]] as [string, string][], h1: ["ترى ما ينمو", "قبل أن يظهر."], ends: ["قبل أن يظهر.", "قبل أن يضعف.", "قبل أن يعطش.", "قبل الحصاد."], stats: [["22", "مؤشراً طيفياً من Sentinel-2", "مؤشراً بيئياً"], ["3–5 أيام", "زمن إعادة مرور القمر", "إعادة المرور"], ["10 – 5 – 2.5 م", "دقة الصورة"]] as [string, string, string?][],
    lead: "صور الأقمار الصناعية، وخرائط التطبيق بمعدلات متغيرة، وتتبّع الآليات، في خريطة واحدة. كل مرور صافٍ لـ Sentinel-2 يكشف حالة المحصول حقلاً بحقل، ويضع أمامك أولاً ما يحتاج إلى تدخّلك.",
    start: "ابدأ مجاناً", demo: "جرّب النسخة التفاعلية",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    note: "قراءات حقيقية لمزارع قرب بسيطا في الجوف من مرور واحد لـ Sentinel-2، وحرارة السطح من Landsat.",
    cardsEy: "المنصة", cardsH: ["ما يقرؤه AgroSyntra", "في حقولك."], cardsP: "اختر مؤشراً: كل بطاقة تعرض المحاور الـ 25 نفسها في الجوف، مقروءة من مرور حقيقي واحد للقمر الصناعي، وفي المنصة يُحسب لحقولك بعد كل مرور صافٍ.",
    cardsCta: "اعرضه على حقلك", under: "الطبقة",
    cards: [
      { name: "الخريطة", ix: "GIS", layer: "map", title: "مزرعتك كاملة على خريطة واحدة", what: "الحقول ومناطق الإنتاجية والآليات والملاحظات، طبقاتٌ على خريطة واحدة.", key: null, does: ["ارسم حدود الحقول أو استوردها", "الآليات والملاحظات في مواقعها على الخريطة", "استيراد وتصدير Shapefile وGeoJSON وISOXML"] },
      { name: "قوة النمو", ix: "NDVI", layer: "ndvi", title: "كثافة الغطاء النباتي ونشاطه", what: "مؤشر NDVI: الأحمر نموّ ضعيف والأخضر نموّ قوي. خريطة جديدة بعد كل مرور صافٍ.", key: ["ضعيف", "قوي"], does: ["رصد بؤر الضعف مبكراً", "مقارنة تاريخين جنباً إلى جنب", "منحنى نموّ لكل حقل على مدار الموسم"] },
      { name: "مناطق الإنتاجية", ix: "Zones", layer: "zones", title: "أين يعطي الحقل أكثر، وأين أقل", what: "مناطق إنتاجية مستقرة، عالية ومنخفضة، مستخلصة من عدة مواسم.", key: ["منخفضة", "مرتفعة"], does: ["ثلاث فئات إنتاجية لكل حقل", "خرائط تطبيق بمعدلات متغيرة للبذور والسماد والماء", "تصدير مباشر إلى أجهزة John Deere وISOXML"] },
      { name: "الكلوروفيل", ix: "NDRE", layer: "ndre", title: "الحالة الغذائية للمحصول", what: "مؤشر الحافة الحمراء NDRE يقدّر الكلوروفيل والنيتروجين، ويبقى حسّاساً في الغطاء الكثيف حين يتشبّع NDVI.", key: ["منخفض", "مرتفع"], does: ["تحديد المناطق الفقيرة بالنيتروجين", "توقيت التسميد التكميلي", "قراءة دقيقة في أواخر الموسم"] },
      { name: "رطوبة النبات", ix: "NDMI", layer: "ndmi", title: "محتوى الماء في الغطاء النباتي", what: "مؤشر NDMI: البني جاف والفيروزي رطب، ويدعمه ميزان مائي يومي للتربة.", key: ["جاف", "رطب"], does: ["متى تروي، وبأي كمية", "ماء منطقة الجذور لكل حقل", "تنبيه قبل الإجهاد المائي"] },
      { name: "الحرارة", ix: "Heat", layer: "heat", title: "الإجهاد الحراري ومخاطر الصقيع", what: "حرارة سطح الحقل من Landsat، ومخاطر الحرّ والصقيع من بيانات الطقس، حقلاً بحقل.", key: ["بارد", "حار"], does: ["تنبيهات الحرّ والصقيع عبر WhatsApp", "أنسب نوافذ الرش", "سجلّ الموسم في التقارير"] },
    ],
    endH: ["حقولك تُرصد من الفضاء", "في هذه اللحظة."], endP: "ابدأ بقراءتها اليوم.",
  },
  fr: {
    eyebrow: "Agriculture de précision, de l’orbite au rang",
    h1: ["Voyez ce qui pousse", "avant que ça se voie."], ends: ["avant que ça se voie.", "avant qu’il faiblisse.", "avant qu’il ait soif.", "avant la récolte."], stats: [["22", "indices Sentinel-2"], ["3–5 jours", "entre deux passages Sentinel-2", "passages Sentinel-2"], ["10 – 5 – 2,5 m", "résolution d’image"]] as [string, string, string?][],
    lead: "Imagerie satellite, cartes de modulation et machines sur une seule carte apaisée. Là où tombe la lumière, la parcelle reprend vie : chaque passage montre ce qui pousse et ce qui a besoin de vous en premier.",
    start: "Commencer gratuitement", demo: "Essayer la démo en direct",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    note: "Lectures réelles : fermes près de Basaita (Al Jouf), un passage Sentinel-2 ; température de surface Landsat.",
    cardsEy: "La plateforme", cardsH: ["Ce qu’AgroSyntra", "lit dans vos parcelles."], cardsP: "Choisissez une lecture. Chaque carte montre les mêmes 25 pivots d’Al Jouf, lus sur un vrai passage satellite ; dans l’application, elle est tracée sur vos parcelles après chaque passage clair.",
    cardsCta: "La voir sur votre parcelle", under: "Couche",
    cards: [
      { name: "Carte", ix: "GIS", layer: "map", title: "Toute l’exploitation sur une carte", what: "Parcelles, zones, machines et notes en couches d’une seule carte.", key: null, does: ["Dessinez ou importez les contours", "Machines et notes sur la même carte", "Shapefile, GeoJSON et ISOXML"] },
      { name: "Vigueur", ix: "NDVI", layer: "ndvi", title: "À quel point la culture est verte et dense", what: "Le rouge est faible, le vert est fort. Une nouvelle carte après chaque passage clair.", key: ["Faible", "Forte"], does: ["Repérez tôt les zones faibles", "Comparez deux dates côte à côte", "Une courbe de saison par parcelle"] },
      { name: "Zones", ix: "Zones", layer: "zones", title: "Où la parcelle donne plus, ou moins", what: "Des zones fortes et faibles stables sur plusieurs saisons.", key: ["Faible", "Forte"], does: ["Trois classes par parcelle", "Modulation des semences, de l’engrais et de l’eau", "Envoyé aux consoles John Deere et ISOXML"] },
      { name: "Chlorophylle", ix: "NDRE", layer: "ndre", title: "À quel point la culture est nourrie", what: "Une lecture du red-edge pour l’azote, plus tard dans la saison.", key: ["Faible", "Forte"], does: ["Trouvez les zones carencées", "Placez l’apport au bon moment", "Lit les couverts denses"] },
      { name: "Eau", ix: "NDMI", layer: "ndmi", title: "Combien d’eau contiennent les plantes", what: "Le brun est sec, le turquoise est humide, avec un bilan hydrique quotidien derrière.", key: ["Sec", "Humide"], does: ["Quand et combien irriguer", "L’eau de la zone racinaire par parcelle", "Alertes avant le stress"] },
      { name: "Chaleur", ix: "Heat", layer: "heat", title: "Où le couvert chauffe", what: "Température de surface Landsat ; risque de chaleur et de gel d’après la météo, parcelle par parcelle.", key: ["Frais", "Chaud"], does: ["Alertes chaleur et gel sur WhatsApp", "Fenêtres de pulvérisation", "Une saison lisible dans les rapports"] },
    ],
    endH: ["Vos parcelles sont déjà", "photographiées."], endP: "Commencez à les lire.",
  },
  sr: {
    eyebrow: "Precizna poljoprivreda, od orbite do reda",
    h1: ["Vidite šta raste", "pre nego što se vidi."], ends: ["pre nego što se vidi.", "pre nego što oslabi.", "pre nego što se osuši.", "pre žetve."], stats: [["22", "indeksa iz Sentinel-2"], ["3–5 dana", "između preleta Sentinel-2", "preleta Sentinel-2"], ["10 – 5 – 2,5 m", "rezolucija snimka"]] as [string, string, string?][],
    lead: "Satelitski podaci, mape promenljive norme i mehanizacija na jednoj mirnoj mapi. Gde padne svetlo, parcela oživi: svaki prelet pokazuje šta raste i šta vas prvo čeka.",
    start: "Počnite besplatno", demo: "Isprobajte demo uživo",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    note: "Stvarna očitavanja: farme kod Basaite (Al Džuf), jedan prelet Sentinel-2; temperatura površine iz Landsata.",
    cardsEy: "Platforma", cardsH: ["Šta AgroSyntra", "čita na vašim parcelama."], cardsP: "Izaberite očitavanje. Svaka kartica prikazuje istih 25 pivota u Al Džufu, očitanih sa jednog stvarnog satelitskog preleta; u aplikaciji se crta na vašim parcelama posle svakog vedrog preleta.",
    cardsCta: "Pogledajte na svojoj parceli", under: "Sloj",
    cards: [
      { name: "Mapa", ix: "GIS", layer: "map", title: "Celo gazdinstvo na jednoj mapi", what: "Parcele, zone, mašine i beleške kao slojevi jedne mape.", key: null, does: ["Nacrtajte ili uvezite granice parcela", "Mašine i beleške na istoj mapi", "Shapefile, GeoJSON i ISOXML"] },
      { name: "Bujnost", ix: "NDVI", layer: "ndvi", title: "Koliko je usev zelen i gust", what: "Crveno je slabo, zeleno je jako. Nova mapa posle svakog vedrog preleta.", key: ["Slabo", "Jako"], does: ["Rano uočite slabe delove", "Uporedite dva datuma jedan pored drugog", "Kriva sezone za svaku parcelu"] },
      { name: "Zone", ix: "Zones", layer: "zones", title: "Gde parcela daje više, a gde manje", what: "Stabilne jake i slabe zone iz više sezona.", key: ["Nisko", "Visoko"], does: ["Tri klase po parceli", "Mape norme za seme, đubrivo i vodu", "Šalje se na John Deere i ISOXML terminale"] },
      { name: "Hlorofil", ix: "NDRE", layer: "ndre", title: "Koliko je usev ishranjen", what: "Očitavanje crvene ivice za azot, kasnije u sezoni.", key: ["Nisko", "Visoko"], does: ["Pronađite gladne delove", "Tempirajte prihranu", "Čita i gust sklop"] },
      { name: "Voda", ix: "NDMI", layer: "ndmi", title: "Koliko vode biljke drže", what: "Smeđe je suvo, tirkizno je vlažno, a iza toga dnevni bilans vode u zemljištu.", key: ["Suvo", "Vlažno"], does: ["Kada i koliko navodnjavati", "Voda u zoni korena za svaku parcelu", "Upozorenja pre stresa"] },
      { name: "Toplota", ix: "Heat", layer: "heat", title: "Gde se usev pregreva", what: "Temperatura površine iz Landsata; rizik od vrućine i mraza iz prognoze, parcelu po parcelu.", key: ["Hladno", "Toplo"], does: ["Upozorenja na vrućinu i mraz na WhatsApp", "Prozori za prskanje", "Sezona koju čitate u izveštajima"] },
    ],
    endH: ["Vaše parcele se već", "fotografišu."], endP: "Počnite da ih čitate.",
  },
};

const RAMP: Record<string, string> = {
  ndvi: "linear-gradient(90deg,#A31A1A,#D7261E,#EF5A2A,#F88B32,#F5C33B,#CFDC45,#93CC4C,#52B348,#1E9A44,#0B7036)",
  ndmi: "linear-gradient(90deg,#8C510A,#BF812D,#DFC27D,#F6E8C3,#C7EAE5,#80CDC1,#35978F,#01665E)",
  zones: "linear-gradient(90deg,#E9D8A6,#C9D77E,#8CC46B,#4FA65F,#1F7A4D)",
};

/** The light theme shows the branch cut out of its night, in its real colours on pearl paper (scripts/branch-cutout.py). */
function useLight() {
  const read = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "light";
  const [light, setLight] = useState(false); // the prerendered page is dark; the browser reads the real theme
  useEffect(() => {
    setLight(read());
    const mo = new MutationObserver(() => setLight(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return light;
}
const imgT = (n: string, light: boolean) => img(light ? `${n}-l` : n);
const heroScenes = (l: boolean): [string, string][] => [[imgT("bloom", l), imgT("bloom", l)], [imgT("bloom", l), imgT("ndvi", l)], [imgT("bloom", l), imgT("ndmi", l)], [imgT("bloom", l), imgT("zones", l)]];

export function StoryHero({ lang, links }: { lang: Lang; links: StoryLinks }) {
  const t = TX[lang];
  const light = useLight();
  // the headline stays; its ending turns every few seconds and the branch under the lamp shows that reading
  const [k, setK] = useState(-1);
  useEffect(() => {
    if (reducedMotion()) return;
    let n = 0;
    setK(-1);
    const id = window.setInterval(() => { if (!document.hidden) { n = (n + 1) % ((TX[lang] as { slogans?: unknown[] }).slogans ?? TX[lang].ends).length; setK(n); } }, 4200);
    return () => window.clearInterval(id);
  }, [lang]);
  const cur = Math.max(0, k);
  const sl = (t as { slogans?: [string, string][] }).slogans;
  const first = sl ? sl[0] : t.h1;
  const cls = (i: number, n: number) => (i === cur ? "on" : i === (cur + n - 1) % n ? "was" : "");
  return (
    <section className="story story-hero" aria-label={first.join(" ")}>
      <Lamp base={imgT("bloom", light)} top={imgT("bloom", light)} scenes={heroScenes(light)} scene={cur % 4}>
        <div className="story-in">
          <div className="story-head">
            <p className="story-ey">{t.eyebrow}</p>
            <h1 className={`story-h${sl ? " story-slogan" : ""}`} aria-label={first.join(" ")}>
              {k < 0 ? <Rise lines={first} dim={1} /> : sl ? (
                <>
                  <span className="swap slogan-swap" aria-hidden>{sl.map(([a, b], i) => (
                    <span key={a} className={cls(i, sl.length)}><span className="rise-line">{a}</span> <span className="rise-line dim">{b}</span></span>
                  ))}</span>
                </>
              ) : (
                <>
                  <span className="rise-line">{t.h1[0]}</span>{" "}
                  <span className="rise-line dim swap" aria-hidden>
                    {t.ends.map((e, i) => <span key={e} className={cls(i, t.ends.length)}>{e}</span>)}
                  </span>
                </>
              )}
            </h1>
          </div>
          <ul className="story-stats">{t.stats.map(([b, s2, sh]) => <li key={s2}><b>{b}</b><span className="st-long">{s2.replace(/Sentinel-2/g, "Sentinel\u20112")}</span><span className="st-short">{(sh ?? s2).replace(/Sentinel-2/g, "Sentinel\u20112")}</span></li>)}</ul>
          <div className="story-foot">
            <div className="story-lead">
              <p className="story-p">{t.lead}</p>
              <Buttons primary={{ href: links.start, label: t.start }} secondary={{ href: links.demo, label: t.demo, ext: true }} />
            </div>
            <ul className="story-strip" dir="ltr">{t.strip.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        </div>
      </Lamp>
    </section>
  );
}

const DWELL = 8000; // ms a reading stays in the platform reel

/** The three zone classes of the farm and their share of its cropped area (zones-c1..3.webp, from the five-zone map:
 *  zones 1–2 low, 3 medium, 4–5 high). */
const ZONE_KEY: { c: number; share: number; name: Record<string, string> }[] = [
  { c: 3, share: 40, name: { en: "High", ar: "مرتفعة", fr: "Forte", sr: "Visoko" } },
  { c: 2, share: 20, name: { en: "Medium", ar: "متوسطة", fr: "Moyenne", sr: "Srednje" } },
  { c: 1, share: 40, name: { en: "Low", ar: "منخفضة", fr: "Faible", sr: "Nisko" } },
];

const KEY_RAMP: Record<string, string> = {
  ndvi: RAMP.ndvi, ndmi: RAMP.ndmi, zones: RAMP.zones,
  ndre: "linear-gradient(90deg,#440154,#3B528B,#21918C,#5EC962,#FDE725)",
  heat: "linear-gradient(90deg,#313695,#4575b4,#74add1,#fee090,#fdae61,#f46d43,#a50026)",
};

export function StoryCards({ lang, start }: { lang: Lang; start: string }) {
  const t = TX[lang];
  // one card per reading in a row that glides; the card in the middle is the current one, its neighbours peek in
  const [i, setI] = useState(1);
  const row = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  // it plays like the hero reel: each reading for DWELL, then the next; hover, focus or the section out of view pause it
  const [hover, setHover] = useState(false);
  const [seen, setSeen] = useState(false);
  const [run, setRun] = useState(0);
  const paused = hover || !seen || reducedMotion();
  const [zone, setZone] = useState(0); // class picked on the zones key (0 = all)
  const [zoneHover, setZoneHover] = useState(0);
  const go = (n: number, smooth = true) => {
    const k = (n + t.cards.length) % t.cards.length;
    setI(k);
    setRun((r) => r + 1);
    const card = row.current?.children[k] as HTMLElement | undefined;
    const r = row.current;
    if (card && r) r.scrollTo({ left: r.scrollLeft + card.getBoundingClientRect().left + card.offsetWidth / 2 - r.getBoundingClientRect().left - r.clientWidth / 2, behavior: smooth && !reducedMotion() ? "smooth" : "auto" });
  };
  useEffect(() => {
    const on = (e: Event) => go((e as CustomEvent<number>).detail);
    addEventListener("ags-tab", on);
    requestAnimationFrame(() => go(1, false));
    return () => removeEventListener("ags-tab", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  // the card nearest the middle becomes current as the row is swiped
  useEffect(() => {
    const r = row.current;
    if (!r) return;
    let raf = 0;
    const pick = () => {
      raf = 0;
      const mid = r.getBoundingClientRect().left + r.clientWidth / 2;
      let best = 0, d = Infinity;
      Array.from(r.children).forEach((c, k) => { const b = c.getBoundingClientRect(); const dd = Math.abs(b.left + b.width / 2 - mid); if (dd < d) { d = dd; best = k; } });
      setI(best);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(pick); };
    r.addEventListener("scroll", on, { passive: true });
    return () => { r.removeEventListener("scroll", on); cancelAnimationFrame(raf); };
  }, []);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(() => go(i + 1), DWELL);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, run, paused]);
  const dir = lang === "ar" ? -1 : 1;
  const c = t.cards[i];
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d * dir + t.cards.length) % t.cards.length;
    go(n);
    (tabs.current?.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <section id="platform" className="story-cards">
      <div className="sc-head">
        <div>
          <p className="story-ey">{t.cardsEy}</p>
          <h2 className="sc-h">{t.cardsH[0]} <em>{t.cardsH[1]}</em></h2>
          <p className="sc-p">{t.cardsP}</p>
        </div>
        <div className="sc-nav">
          <button type="button" aria-label={lang === "ar" ? "السابق" : "Previous"} onClick={() => go(i - 1)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="flip"><path d="M15 6l-6 6 6 6" /></svg></button>
          <button type="button" aria-label={lang === "ar" ? "التالي" : "Next"} onClick={() => go(i + 1)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="flip"><path d="M9 6l6 6-6 6" /></svg></button>
        </div>
      </div>
      <div className="sc-row" ref={row} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
        {t.cards.map((x, k) => (
          <article key={x.ix} className={`sc-card${k === i ? " on" : ""}`} id={`sc-panel-${k}`} role="tabpanel" aria-labelledby={`sc-tab-${k}`} onClick={() => k !== i && go(k)}>
            <div className="sc-media is-map">
              <PivotScene layer={x.layer as SceneLayer} active={k === i} focus={x.layer === "zones" ? zoneHover || zone : 0} label={(p) => pivotLabel(x.layer, p, lang)} />
              <span className="pv-attr" dir="ltr">Imagery © Esri, Maxar · {x.layer === "heat" ? `Landsat 8/9 C2 L2 (USGS), ${FARM.lstDate}` : `Sentinel-2 L2A © Copernicus, ${FARM.date}`}</span>
              <span className="sc-under" dir="ltr">{t.under}: {x.ix}</span>
              {x.layer === "zones" && (
                <div className="sc-zkey" role="group" aria-label={x.ix} onClick={(e) => e.stopPropagation()} onMouseLeave={() => setZoneHover(0)}>
                  {ZONE_KEY.map((z) => (
                    <button key={z.c} type="button" className={`sc-zk sc-zk${z.c}`} aria-pressed={zone === z.c} tabIndex={k === i ? 0 : -1}
                      onClick={() => setZone(zone === z.c ? 0 : z.c)} onMouseEnter={() => setZoneHover(z.c)} onFocus={() => setZoneHover(z.c)} onBlur={() => setZoneHover(0)}>
                      <i aria-hidden /><span>{z.name[lang] ?? z.name.en}</span><b dir="ltr">{z.share}%</b>
                    </button>
                  ))}
                </div>
              )}
              {x.layer !== "zones" && x.key && KEY_RAMP[x.layer] && <span className="sc-key" dir="ltr"><span>{x.key[0]}</span><i style={{ background: KEY_RAMP[x.layer] }} /><span>{x.key[1]}</span></span>}
            </div>
          </article>
        ))}
      </div>
      <div className={`sc-bars${paused ? " paused" : ""}`} role="tablist" aria-label={t.cardsEy} ref={tabs} onKeyDown={key}>
        {t.cards.map((x, k) => (
          <button key={x.ix} type="button" role="tab" id={`sc-tab-${k}`} aria-selected={k === i} aria-controls={`sc-panel-${k}`} tabIndex={k === i ? 0 : -1} onClick={() => go(k)}
            className={k < i ? "seen" : undefined}>
            <i>{k === i && <b key={`${i}-${run}`} style={{ animationDuration: `${DWELL}ms` }} />}</i>
            <span>{x.name}{x.ix !== x.name && <small dir="ltr">{x.ix}</small>}</span>
          </button>
        ))}
      </div>
      <div className="sc-cap" key={i} aria-live="polite">
        <div>
          <p className="story-ey">{c.name} · <span dir="ltr">{c.ix}</span></p>
          <h3>{c.title}</h3>
          <p className="sc-what">{c.what}</p>
        </div>
        <ul>{c.does.map((d) => <li key={d}>{d}</li>)}</ul>
      </div>
      <div className="sc-foot">
        <a className="sbtn fill" href={start}>{t.cardsCta}</a>
        <p className="sc-note">{t.note}</p>
      </div>
    </section>
  );
}

export function StoryEnd({ lang, links }: { lang: Lang; links: StoryLinks }) {
  const t = TX[lang];
  const light = useLight();
  return (
    <section className="story story-end">
      <Lamp base={imgT("bloom", light)} top={imgT("bloom", light)} phase={5}>
        <div className="story-in story-in--end">
          <h2 className="story-h"><Rise lines={t.endH} dim={1} /></h2>
          <p className="story-p">{t.endP}</p>
          <Buttons primary={{ href: links.start, label: t.start }} secondary={{ href: links.demo, label: t.demo, ext: true }} />
        </div>
      </Lamp>
    </section>
  );
}
