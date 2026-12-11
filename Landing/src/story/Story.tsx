import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type React from "react";
import { NDMI, NDVI, ZONES } from "./grids";
import { PivotScene } from "./PivotScene";
import { FARM } from "./farm";
import "./story.css";

export type Lang = "en" | "ar" | "fr" | "sr";

/* The landing as one story about one branch, after the "spotlight reveal" hero: two photos of the same branch lie on
   top of each other, framed the same, and a radial mask on the upper one is a lamp. Only the mask moves (CSS
   variables written to the node, no React state per frame). Until someone moves, the lamp wanders along the branch
   on its own path; after the first touch it follows the pointer. Under reduced motion it rests on the flowers.

   Pages 2–4 use the same lamp over the flowering branch, and under it the branch is shown as a reading: NDVI,
   NDMI, productivity zones. Those colours are worked out from the photo's own greenness (scripts/story-layers.py):
   they show the idea, they are not a measurement, and the page says so. */

const BASE = import.meta.env.BASE_URL;
const PIVOT_WORD: Record<Lang, string> = { en: "Pivot", ar: "محور", fr: "Pivot", sr: "Pivot" };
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
type Reading = { grid: string; say: (v: number) => string };
const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function Lamp({ base, top, phase = 0, reading, className = "", children }: { base: string; top: string; phase?: number; reading?: Reading; className?: string; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLSpanElement>(null);
  const say = useRef(reading?.say);
  say.current = reading?.say;
  const grid = reading?.grid;
  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const el: HTMLDivElement = node;
    const reduced = reducedMotion();
    const cells = grid ? decode(grid) : null;
    let w = el.clientWidth, h = el.clientHeight, raf = 0, on = false, t0 = 0, grabbed = false, last = "";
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
      if (cells && chip.current && say.current) {
        // the reading at the centre of the lamp, in photo coordinates
        const xi = (cur.x * w - ox) / sw, yi = (cur.y * h - oy) / sh;
        const c = cells[Math.min(35, Math.max(0, Math.floor(yi * 36))) * 64 + Math.min(63, Math.max(0, Math.floor(xi * 64)))];
        const txt = c === 255 ? "" : say.current(c / 254);
        if (txt !== last) { last = txt; chip.current.textContent = txt; chip.current.style.opacity = txt && e > 0.6 ? "1" : "0"; }
      }
      if (!reduced || grabbed) raf = requestAnimationFrame(frame);
    }
    const lead = (x: number, y: number) => {
      if (reduced) return;
      const r = el.getBoundingClientRect();
      grabbed = true; target.x = (x - r.left) / r.width; target.y = (y - r.top) / r.height;
      if (!raf && on) raf = requestAnimationFrame(frame);
    };
    const pm = (e: PointerEvent) => { if (!(e.target as Element).closest("a,button")) lead(e.clientX, e.clientY); };
    const tm = (e: TouchEvent) => { const p = e.touches[0]; if (p) lead(p.clientX, p.clientY); };
    el.addEventListener("pointermove", pm);
    el.addEventListener("touchmove", tm, { passive: true });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); el.removeEventListener("pointermove", pm); el.removeEventListener("touchmove", tm); };
  }, [phase, grid]);
  return (
    <div ref={stage} className={`lamp ${className}`} style={{ "--sx": `${REST[0] * 100}%`, "--sy": `${REST[1] * 100}%`, "--r": reducedMotion() ? "390px" : "0px" } as CSSProperties}>
      <img className="lamp-img" src={base} alt="" aria-hidden draggable={false} />
      <img className="lamp-img lamp-top" src={top} alt="" aria-hidden draggable={false} />
      <div className="lamp-glow" aria-hidden />
      <div className="lamp-shade" aria-hidden />
      {reading && <span ref={chip} className="lamp-chip" aria-hidden />}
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
    h1: ["See what grows", "before it shows."],
    lead: "Satellite intelligence, variable-rate maps and machinery on one calm map. Where the light falls, the field comes back to life: every pass shows what is growing and what needs you first.",
    start: "Start free", demo: "Try the live demo",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    pages: [
      { id: "satellite", ey: "Satellite intelligence", h: ["It greens up.", "You see it first."], p: "Each clear Sentinel-2 pass becomes a vigour map of every field, cloud-filtered and charted over the season: 22 indices, about every five days.", key: ["Low", "High"], cta: "See the indices" },
      { id: "water", ey: "Irrigation", h: ["Water you can't see.", "Until now."], p: "A daily soil-water balance for each field: what the roots hold, what the crop will use this week and how much to put back.", key: ["Dry", "Wet"], cta: "Plan irrigation" },
      { id: "harvest", ey: "Precision agriculture", h: ["From flower", "to harvest."], p: "Stable high and low zones from several seasons become rate maps for seed, fertiliser and water, sent to John Deere, ISOXML and Shapefile terminals.", key: ["Low", "High"], cta: "Make a rate map" },
    ],
    say: { ndvi: (v: number) => `NDVI ${(0.1 + 0.8 * v).toFixed(2)}`, ndmi: (v: number) => `NDMI ${(-0.3 + 0.8 * v).toFixed(2)}`, zones: (v: number) => `Zone ${1 + Math.round(v * 4)} of 5` },
    note: "Colours under the light are worked out from the photo, to show the idea.",
    cardsEy: "The platform", cardsH: ["What AgroSyntra", "reads in your fields."], cardsP: "Pick a reading. The picture shows it on a plant; in the app it is drawn on every field, after every clear satellite pass.",
    cardsCta: "See it on your field", under: "Under the light",
    cards: [
      { name: "Map", ix: "GIS", layer: "pivot", title: "Every farm on one map", what: "Fields, zones, machines and notes as layers of one map.", key: null, does: ["Draw or import field boundaries", "Machines and notes on the same map", "Shapefile, GeoJSON and ISOXML"] },
      { name: "Vigour", ix: "NDVI", layer: "ndvi", title: "How green and dense the crop is", what: "Red is weak, green is strong. A new map after every clear pass.", key: ["Weak", "Strong"], does: ["Spot weak patches early", "Compare two dates side by side", "A season curve for every field"] },
      { name: "Zones", ix: "Zones", layer: "zones", title: "Where the field gives more, or less", what: "Stable high and low zones from several seasons.", key: ["Low", "High"], does: ["Five zones per field", "Rate maps for seed, fertiliser and water", "Sent to John Deere and ISOXML terminals"] },
      { name: "Chlorophyll", ix: "NDRE", layer: "ndre", title: "How well the crop is fed", what: "A red-edge reading for nitrogen, later in the season.", key: ["Low", "High"], does: ["Find hungry areas", "Time the top dressing", "Reads dense canopies"] },
      { name: "Water", ix: "NDMI", layer: "ndmi", title: "How much water the plants hold", what: "Brown is dry, teal is wet, with a daily soil-water balance behind it.", key: ["Dry", "Wet"], does: ["When and how much to irrigate", "Root-zone water for each field", "Alerts before stress"] },
      { name: "Heat", ix: "Heat", layer: "heat", title: "Where the canopy runs hot", what: "Heat and frost risk from the weather, field by field.", key: ["Cool", "Hot"], does: ["Heat and frost alerts on WhatsApp", "Spray windows", "A season you can read in reports"] },
    ],
    endH: ["Your fields are already", "being photographed."], endP: "Start reading them.",
  },
  ar: {
    eyebrow: "زراعة دقيقة، من المدار إلى الحقل",
    h1: ["ترى ما ينمو", "قبل أن يظهر."],
    lead: "صور الأقمار الصناعية وخرائط التسميد بالمعدل المتغير ومتابعة الآليات على خريطة واحدة هادئة. حيث يقع الضوء يعود الحقل إلى الحياة: كل مرور للقمر يُظهر ما ينمو وما يحتاجك أولاً.",
    start: "ابدأ مجاناً", demo: "جرّب النسخة الحية",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    pages: [
      { id: "satellite", ey: "صور الأقمار الصناعية", h: ["يخضرّ الحقل،", "وتراه أنت أولاً."], p: "كل مرور صافٍ لـ Sentinel-2 يصبح خريطة نشاط لكل حقل، منقّاة من الغيوم ومرسومة على منحنى الموسم: 22 مؤشراً، كل خمسة أيام تقريباً.", key: ["منخفض", "مرتفع"], cta: "اطّلع على المؤشرات" },
      { id: "water", ey: "الري", h: ["ماء لا تراه،", "حتى الآن."], p: "موازنة يومية لماء التربة في كل حقل: ما تحتفظ به الجذور، وما سيستهلكه المحصول هذا الأسبوع، وكم يلزم أن تعيد.", key: ["جاف", "رطب"], cta: "خطّط الري" },
      { id: "harvest", ey: "الزراعة الدقيقة", h: ["من الزهرة", "إلى الحصاد."], p: "المناطق الثابتة العالية والمنخفضة عبر عدة مواسم تصبح خرائط معدّلات للبذور والسماد والماء، تُرسل إلى أجهزة John Deere وISOXML وShapefile.", key: ["منخفض", "مرتفع"], cta: "أنشئ خريطة معدّلات" },
    ],
    say: { ndvi: (v: number) => `NDVI ${(0.1 + 0.8 * v).toFixed(2)}`, ndmi: (v: number) => `NDMI ${(-0.3 + 0.8 * v).toFixed(2)}`, zones: (v: number) => `المنطقة ${1 + Math.round(v * 4)} من 5` },
    note: "الألوان تحت الضوء محسوبة من الصورة لتوضيح الفكرة.",
    cardsEy: "المنصة", cardsH: ["ما يقرؤه AgroSyntra", "في حقولك."], cardsP: "اختر قراءة. الصورة تعرضها على نبتة، وفي التطبيق تُرسم على كل حقل بعد كل مرور صافٍ للقمر الصناعي.",
    cardsCta: "شاهدها على حقلك", under: "تحت الضوء",
    cards: [
      { name: "الخريطة", ix: "GIS", layer: "pivot", title: "مزرعتك كلها على خريطة واحدة", what: "الحقول والمناطق والآليات والملاحظات كطبقات لخريطة واحدة.", key: null, does: ["ارسم حدود الحقول أو استوردها", "الآليات والملاحظات على الخريطة نفسها", "Shapefile وGeoJSON وISOXML"] },
      { name: "النشاط", ix: "NDVI", layer: "ndvi", title: "مدى خضرة المحصول وكثافته", what: "الأحمر ضعيف والأخضر قوي. خريطة جديدة بعد كل مرور صافٍ.", key: ["ضعيف", "قوي"], does: ["اكتشف البقع الضعيفة مبكراً", "قارن تاريخين جنباً إلى جنب", "منحنى موسم لكل حقل"] },
      { name: "المناطق", ix: "Zones", layer: "zones", title: "أين يعطي الحقل أكثر أو أقل", what: "مناطق ثابتة عالية ومنخفضة من عدة مواسم.", key: ["منخفض", "مرتفع"], does: ["خمس مناطق لكل حقل", "خرائط معدّلات للبذور والسماد والماء", "تُرسل إلى أجهزة John Deere وISOXML"] },
      { name: "الكلوروفيل", ix: "NDRE", layer: "ndre", title: "مدى تغذية المحصول", what: "قراءة الحافة الحمراء للنيتروجين، في وقت متأخر من الموسم.", key: ["منخفض", "مرتفع"], does: ["حدّد المناطق الجائعة", "وقّت التسميد الإضافي", "تقرأ الغطاء الكثيف"] },
      { name: "الماء", ix: "NDMI", layer: "ndmi", title: "كم من الماء تحمل النباتات", what: "البني جاف والفيروزي رطب، ووراءه موازنة يومية لماء التربة.", key: ["جاف", "رطب"], does: ["متى وكم تروي", "ماء منطقة الجذور لكل حقل", "تنبيهات قبل الإجهاد"] },
      { name: "الحرارة", ix: "Heat", layer: "heat", title: "أين يسخن الغطاء النباتي", what: "خطر الحر والصقيع من الطقس، حقلاً بحقل.", key: ["بارد", "حار"], does: ["تنبيهات الحر والصقيع على WhatsApp", "نوافذ الرش", "موسم تقرؤه في التقارير"] },
    ],
    endH: ["حقولك تُصوَّر", "الآن بالفعل."], endP: "ابدأ بقراءتها.",
  },
  fr: {
    eyebrow: "Agriculture de précision, de l’orbite au rang",
    h1: ["Voyez ce qui pousse", "avant que ça se voie."],
    lead: "Imagerie satellite, cartes de modulation et machines sur une seule carte apaisée. Là où tombe la lumière, la parcelle reprend vie : chaque passage montre ce qui pousse et ce qui a besoin de vous en premier.",
    start: "Commencer gratuitement", demo: "Essayer la démo en direct",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    pages: [
      { id: "satellite", ey: "Imagerie satellite", h: ["Ça verdit.", "Vous le voyez d’abord."], p: "Chaque passage clair de Sentinel-2 devient une carte de vigueur de chaque parcelle, sans nuages et tracée sur la saison : 22 indices, environ tous les cinq jours.", key: ["Faible", "Fort"], cta: "Voir les indices" },
      { id: "water", ey: "Irrigation", h: ["L’eau qu’on ne voit pas.", "Jusqu’à maintenant."], p: "Un bilan hydrique quotidien pour chaque parcelle : ce que retiennent les racines, ce que la culture consommera cette semaine et combien rendre.", key: ["Sec", "Humide"], cta: "Planifier l’irrigation" },
      { id: "harvest", ey: "Agriculture de précision", h: ["De la fleur", "à la récolte."], p: "Les zones fortes et faibles stables sur plusieurs saisons deviennent des cartes de modulation pour les semences, l’engrais et l’eau, envoyées aux consoles John Deere, ISOXML et Shapefile.", key: ["Faible", "Forte"], cta: "Créer une carte de modulation" },
    ],
    say: { ndvi: (v: number) => `NDVI ${(0.1 + 0.8 * v).toFixed(2)}`, ndmi: (v: number) => `NDMI ${(-0.3 + 0.8 * v).toFixed(2)}`, zones: (v: number) => `Zone ${1 + Math.round(v * 4)} sur 5` },
    note: "Les couleurs sous la lumière sont calculées à partir de la photo, pour illustrer l’idée.",
    cardsEy: "La plateforme", cardsH: ["Ce qu’AgroSyntra", "lit dans vos parcelles."], cardsP: "Choisissez une lecture. L’image la montre sur une plante ; dans l’application, elle est tracée sur chaque parcelle après chaque passage clair.",
    cardsCta: "La voir sur votre parcelle", under: "Sous la lumière",
    cards: [
      { name: "Carte", ix: "GIS", layer: "pivot", title: "Toute l’exploitation sur une carte", what: "Parcelles, zones, machines et notes en couches d’une seule carte.", key: null, does: ["Dessinez ou importez les contours", "Machines et notes sur la même carte", "Shapefile, GeoJSON et ISOXML"] },
      { name: "Vigueur", ix: "NDVI", layer: "ndvi", title: "À quel point la culture est verte et dense", what: "Le rouge est faible, le vert est fort. Une nouvelle carte après chaque passage clair.", key: ["Faible", "Forte"], does: ["Repérez tôt les zones faibles", "Comparez deux dates côte à côte", "Une courbe de saison par parcelle"] },
      { name: "Zones", ix: "Zones", layer: "zones", title: "Où la parcelle donne plus, ou moins", what: "Des zones fortes et faibles stables sur plusieurs saisons.", key: ["Faible", "Forte"], does: ["Cinq zones par parcelle", "Modulation des semences, de l’engrais et de l’eau", "Envoyé aux consoles John Deere et ISOXML"] },
      { name: "Chlorophylle", ix: "NDRE", layer: "ndre", title: "À quel point la culture est nourrie", what: "Une lecture du red-edge pour l’azote, plus tard dans la saison.", key: ["Faible", "Forte"], does: ["Trouvez les zones carencées", "Placez l’apport au bon moment", "Lit les couverts denses"] },
      { name: "Eau", ix: "NDMI", layer: "ndmi", title: "Combien d’eau contiennent les plantes", what: "Le brun est sec, le turquoise est humide, avec un bilan hydrique quotidien derrière.", key: ["Sec", "Humide"], does: ["Quand et combien irriguer", "L’eau de la zone racinaire par parcelle", "Alertes avant le stress"] },
      { name: "Chaleur", ix: "Heat", layer: "heat", title: "Où le couvert chauffe", what: "Risque de chaleur et de gel d’après la météo, parcelle par parcelle.", key: ["Frais", "Chaud"], does: ["Alertes chaleur et gel sur WhatsApp", "Fenêtres de pulvérisation", "Une saison lisible dans les rapports"] },
    ],
    endH: ["Vos parcelles sont déjà", "photographiées."], endP: "Commencez à les lire.",
  },
  sr: {
    eyebrow: "Precizna poljoprivreda, od orbite do reda",
    h1: ["Vidite šta raste", "pre nego što se vidi."],
    lead: "Satelitski podaci, mape promenljive norme i mehanizacija na jednoj mirnoj mapi. Gde padne svetlo, parcela oživi: svaki prelet pokazuje šta raste i šta vas prvo čeka.",
    start: "Počnite besplatno", demo: "Isprobajte demo uživo",
    strip: ["Sentinel-2", "John Deere", "Trimble", "ISOXML", "Shapefile", "Traccar", "Open-Meteo", "WhatsApp"],
    pages: [
      { id: "satellite", ey: "Satelitski podaci", h: ["Ozeleni.", "Vi to vidite prvi."], p: "Svaki vedar prelet Sentinel-2 postaje mapa bujnosti svake parcele, bez oblaka i ucrtana kroz sezonu: 22 indeksa, otprilike na svakih pet dana.", key: ["Slabo", "Jako"], cta: "Pogledajte indekse" },
      { id: "water", ey: "Navodnjavanje", h: ["Voda koju ne vidite.", "Do sada."], p: "Dnevni bilans vode u zemljištu za svaku parcelu: koliko korenje drži, koliko će usev potrošiti ove nedelje i koliko treba vratiti.", key: ["Suvo", "Vlažno"], cta: "Isplanirajte navodnjavanje" },
      { id: "harvest", ey: "Precizna poljoprivreda", h: ["Od cveta", "do žetve."], p: "Stabilne jake i slabe zone iz više sezona postaju mape promenljive norme za seme, đubrivo i vodu, poslate na John Deere, ISOXML i Shapefile terminale.", key: ["Nisko", "Visoko"], cta: "Napravite mapu norme" },
    ],
    say: { ndvi: (v: number) => `NDVI ${(0.1 + 0.8 * v).toFixed(2)}`, ndmi: (v: number) => `NDMI ${(-0.3 + 0.8 * v).toFixed(2)}`, zones: (v: number) => `Zona ${1 + Math.round(v * 4)} od 5` },
    note: "Boje pod svetlom izračunate su iz fotografije, da prikažu ideju.",
    cardsEy: "Platforma", cardsH: ["Šta AgroSyntra", "čita na vašim parcelama."], cardsP: "Izaberite očitavanje. Slika ga pokazuje na biljci; u aplikaciji se crta na svakoj parceli posle svakog vedrog preleta.",
    cardsCta: "Pogledajte na svojoj parceli", under: "Pod svetlom",
    cards: [
      { name: "Mapa", ix: "GIS", layer: "pivot", title: "Celo gazdinstvo na jednoj mapi", what: "Parcele, zone, mašine i beleške kao slojevi jedne mape.", key: null, does: ["Nacrtajte ili uvezite granice parcela", "Mašine i beleške na istoj mapi", "Shapefile, GeoJSON i ISOXML"] },
      { name: "Bujnost", ix: "NDVI", layer: "ndvi", title: "Koliko je usev zelen i gust", what: "Crveno je slabo, zeleno je jako. Nova mapa posle svakog vedrog preleta.", key: ["Slabo", "Jako"], does: ["Rano uočite slabe delove", "Uporedite dva datuma jedan pored drugog", "Kriva sezone za svaku parcelu"] },
      { name: "Zone", ix: "Zones", layer: "zones", title: "Gde parcela daje više, a gde manje", what: "Stabilne jake i slabe zone iz više sezona.", key: ["Nisko", "Visoko"], does: ["Pet zona po parceli", "Mape norme za seme, đubrivo i vodu", "Šalje se na John Deere i ISOXML terminale"] },
      { name: "Hlorofil", ix: "NDRE", layer: "ndre", title: "Koliko je usev ishranjen", what: "Očitavanje crvene ivice za azot, kasnije u sezoni.", key: ["Nisko", "Visoko"], does: ["Pronađite gladne delove", "Tempirajte prihranu", "Čita i gust sklop"] },
      { name: "Voda", ix: "NDMI", layer: "ndmi", title: "Koliko vode biljke drže", what: "Smeđe je suvo, tirkizno je vlažno, a iza toga dnevni bilans vode u zemljištu.", key: ["Suvo", "Vlažno"], does: ["Kada i koliko navodnjavati", "Voda u zoni korena za svaku parcelu", "Upozorenja pre stresa"] },
      { name: "Toplota", ix: "Heat", layer: "heat", title: "Gde se usev pregreva", what: "Rizik od vrućine i mraza iz vremenske prognoze, parcelu po parcelu.", key: ["Hladno", "Toplo"], does: ["Upozorenja na vrućinu i mraz na WhatsApp", "Prozori za prskanje", "Sezona koju čitate u izveštajima"] },
    ],
    endH: ["Vaše parcele se već", "fotografišu."], endP: "Počnite da ih čitate.",
  },
};

const RAMP: Record<string, string> = {
  ndvi: "linear-gradient(90deg,#A31A1A,#D7261E,#EF5A2A,#F88B32,#F5C33B,#CFDC45,#93CC4C,#52B348,#1E9A44,#0B7036)",
  ndmi: "linear-gradient(90deg,#8C510A,#BF812D,#DFC27D,#F6E8C3,#C7EAE5,#80CDC1,#35978F,#01665E)",
  zones: "linear-gradient(90deg,#E9D8A6,#C9D77E,#8CC46B,#4FA65F,#1F7A4D)",
};

export function StoryHero({ lang, links }: { lang: Lang; links: StoryLinks }) {
  const t = TX[lang];
  return (
    <section className="story story-hero" aria-label={t.h1.join(" ")}>
      <Lamp base={img("charred")} top={img("bloom")}>
        <div className="story-in">
          <div className="story-head">
            <p className="story-ey">{t.eyebrow}</p>
            <h1 className="story-h"><Rise lines={t.h1} /></h1>
          </div>
          <div className="story-foot">
            <p className="story-p">{t.lead}</p>
            <Buttons primary={{ href: links.start, label: t.start }} secondary={{ href: links.demo, label: t.demo, ext: true }} />
            <ul className="story-strip" dir="ltr">{t.strip.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
        </div>
      </Lamp>
    </section>
  );
}

export function StoryPages({ lang, links }: { lang: Lang; links: StoryLinks }) {
  const t = TX[lang];
  const layer = ["ndvi", "ndmi", "zones"] as const;
  const grids = { ndvi: NDVI, ndmi: NDMI, zones: ZONES };
  return (
    <>
      {t.pages.map((pg, i) => {
        const k = layer[i];
        return (
          <section key={pg.id} id={pg.id} className="story story-page">
            <Lamp base={img("bloom")} top={img(k)} phase={i + 1} reading={{ grid: grids[k], say: t.say[k] }}>
              <div className="story-in">
                <div className="story-head">
                  <p className="story-ey">{pg.ey}</p>
                  <h2 className="story-h"><Rise lines={pg.h} dim={1} /></h2>
                </div>
                <div className="story-foot">
                  <p className="story-p">{pg.p}</p>
                  <Buttons primary={{ href: links.start, label: pg.cta }} />
                </div>
                <div className="story-key" dir="ltr"><span>{pg.key[0]}</span><i style={{ background: RAMP[k] }} /><span>{pg.key[1]}</span></div>
                <p className="story-note">{t.note}</p>
              </div>
            </Lamp>
          </section>
        );
      })}
    </>
  );
}

/** Page 5: one reading at a time. Tabs with plain names (the index second); a large moving picture of the branch with
 *  the reading under a drifting light and its colour key; beside it what the reading is, three things you do with it
 *  and a button. Two images and a moving mask, no video. */
const KEY_RAMP: Record<string, string> = {
  ndvi: RAMP.ndvi, ndmi: RAMP.ndmi, zones: RAMP.zones,
  ndre: "linear-gradient(90deg,#440154,#3B528B,#21918C,#5EC962,#FDE725)",
  heat: "linear-gradient(90deg,#000004,#57106E,#BC3754,#F98E09,#FCFFA4)",
};
export function StoryCards({ lang, start }: { lang: Lang; start: string }) {
  const t = TX[lang];
  const [i, setI] = useState(1);
  const c = t.cards[i];
  const tabs = useRef<HTMLDivElement>(null);
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d * (lang === "ar" ? -1 : 1) + t.cards.length) % t.cards.length;
    setI(n);
    (tabs.current?.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <section id="platform" className="story-cards">
      <div className="sc-head">
        <p className="story-ey">{t.cardsEy}</p>
        <h2 className="sc-h">{t.cardsH[0]} <em>{t.cardsH[1]}</em></h2>
        <p className="sc-p">{t.cardsP}</p>
      </div>
      <div className="sc-tabs" role="tablist" aria-label={t.cardsEy} ref={tabs} onKeyDown={key}>
        {t.cards.map((x, k) => (
          <button key={x.ix} type="button" role="tab" id={`sc-tab-${k}`} aria-selected={k === i} aria-controls="sc-panel" tabIndex={k === i ? 0 : -1} onClick={() => setI(k)}>
            {x.name}{x.ix !== x.name && <small dir="ltr">{x.ix}</small>}
          </button>
        ))}
      </div>
      <div className="sc-stage" id="sc-panel" role="tabpanel" aria-labelledby={`sc-tab-${i}`}>
        <div className={`sc-media${c.layer === "pivot" ? " is-map" : ""}`}>
          {c.layer === "pivot" ? (
            <>
              <PivotScene label={(p) => `${PIVOT_WORD[lang]} ${p.name.slice(-1)} · NDVI ${p.ndvi.toFixed(2)}`} />
              <span className="pv-attr" dir="ltr">Imagery © Esri, Maxar · NDVI Sentinel-2 L2A © Copernicus, {FARM.date}</span>
            </>
          ) : (
            <>
              <img src={img("base")} alt="" aria-hidden loading="lazy" />
              <img key={c.layer} className="sc-lay" src={img(c.layer)} alt="" aria-hidden loading="lazy" />
            </>
          )}
          <span className="sc-under" dir="ltr">{t.under}: {c.ix}</span>
          {c.key && KEY_RAMP[c.layer] && <span className="sc-key" dir="ltr"><span>{c.key[0]}</span><i style={{ background: KEY_RAMP[c.layer] }} /><span>{c.key[1]}</span></span>}
        </div>
        <div className="sc-side" key={i}>
          <p className="story-ey">{c.name} · <span dir="ltr">{c.ix}</span></p>
          <h3>{c.title}</h3>
          <p className="sc-what">{c.what}</p>
          <ul>{c.does.map((d) => <li key={d}>{d}</li>)}</ul>
          <a className="sbtn fill" href={start}>{t.cardsCta}</a>
          {c.layer !== "pivot" && <p className="sc-note">{t.note}</p>}
        </div>
      </div>
    </section>
  );
}

export function StoryEnd({ lang, links }: { lang: Lang; links: StoryLinks }) {
  const t = TX[lang];
  return (
    <section className="story story-end">
      <Lamp base={img("charred")} top={img("bloom")} phase={5}>
        <div className="story-in story-in--end">
          <h2 className="story-h"><Rise lines={t.endH} dim={1} /></h2>
          <p className="story-p">{t.endP}</p>
          <Buttons primary={{ href: links.start, label: t.start }} secondary={{ href: links.demo, label: t.demo, ext: true }} />
        </div>
      </Lamp>
    </section>
  );
}
