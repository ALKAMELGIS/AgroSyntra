import { ArrowRight } from "lucide-react";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { NDMI, NDVI, ZONES } from "./grids";
import "./story.css";

/* The landing as one story about one branch, after the "spotlight reveal" hero: two photos of the same branch lie on
   top of each other, framed the same, and a radial mask on the upper one is a lamp. Only the mask moves (CSS
   variables written to the node, no React state per frame). Until someone moves, the lamp wanders along the branch
   on its own path; after the first touch it follows the pointer. Under reduced motion it rests on the flowers.

   Pages 2–4 use the same lamp over the flowering branch, and under it the branch is shown as a reading: NDVI,
   NDMI, productivity zones. Those colours are worked out from the photo's own greenness (scripts/story-layers.py):
   they show the idea, they are not a measurement, and the page says so. */

const BASE = import.meta.env.BASE_URL;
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
      {secondary && <a className="sbtn line" href={secondary.href} {...(secondary.ext ? { target: "_blank", rel: "noopener" } : {})}>{secondary.label}</a>}
    </div>
  );
}

export type StoryLinks = { start: string; demo: string; pricing: string };

const TX = {
  en: {
    eyebrow: "Precision agriculture, from orbit to row",
    h1: ["Every field,", "seen from space."],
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
    cardsEy: "The platform", cardsH: ["Six disciplines,", "one map."], cardsP: "One branch, six ways the satellite reads it.",
    cards: [["01", "Every farm on one map", "GIS", "edges"], ["02", "22 indices, every pass", "NDVI", "ndvi"], ["03", "Rates that follow the field", "Zones", "zones"],
      ["04", "Decisions, explained", "NDRE", "ndre"], ["05", "Water where the roots are", "NDMI", "ndmi"], ["06", "A season you can read", "Heat", "heat"]],
    endH: ["Your fields are already", "being photographed."], endP: "Start reading them.",
  },
  ar: {
    eyebrow: "زراعة دقيقة، من المدار إلى الحقل",
    h1: ["حقولك كلها،", "تراها من الفضاء."],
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
    cardsEy: "المنصة", cardsH: ["ست قدرات،", "على خريطة واحدة."], cardsP: "غصن واحد، وست طرق يقرؤه بها القمر الصناعي.",
    cards: [["01", "مزرعتك كلها على خريطة واحدة", "GIS", "edges"], ["02", "22 مؤشراً في كل مرور", "NDVI", "ndvi"], ["03", "معدّلات تتبع الحقل", "Zones", "zones"],
      ["04", "قرارات مع أسبابها", "NDRE", "ndre"], ["05", "الماء حيث الجذور", "NDMI", "ndmi"], ["06", "موسم تقرؤه بوضوح", "Heat", "heat"]],
    endH: ["حقولك تُصوَّر", "الآن بالفعل."], endP: "ابدأ بقراءتها.",
  },
};

const RAMP: Record<string, string> = {
  ndvi: "linear-gradient(90deg,#A31A1A,#D7261E,#EF5A2A,#F88B32,#F5C33B,#CFDC45,#93CC4C,#52B348,#1E9A44,#0B7036)",
  ndmi: "linear-gradient(90deg,#8C510A,#BF812D,#DFC27D,#F6E8C3,#C7EAE5,#80CDC1,#35978F,#01665E)",
  zones: "linear-gradient(90deg,#E9D8A6,#C9D77E,#8CC46B,#4FA65F,#1F7A4D)",
};

export function StoryHero({ lang, links }: { lang: "en" | "ar"; links: StoryLinks }) {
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

export function StoryPages({ lang, links }: { lang: "en" | "ar"; links: StoryLinks }) {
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

/** Page 5: wide moving cards in a row, one reading each — the branch with a light drifting over it and, under the
 *  light, the reading (as the partner cards of askorth.com). Two images and a moving mask per card, no video. */
export function StoryCards({ lang }: { lang: "en" | "ar" }) {
  const t = TX[lang];
  const row = useRef<HTMLDivElement>(null);
  const step = (d: number) => row.current?.scrollBy({ left: d * (row.current.clientWidth * 0.7) * (lang === "ar" ? -1 : 1), behavior: "smooth" });
  return (
    <section id="platform" className="story-cards">
      <div className="sc-head">
        <div>
          <p className="story-ey">{t.cardsEy}</p>
          <h2 className="sc-h">{t.cardsH[0]} <em>{t.cardsH[1]}</em></h2>
          <p className="sc-p">{t.cardsP}</p>
        </div>
        <div className="sc-nav">
          <button type="button" aria-label={lang === "ar" ? "السابق" : "Previous"} onClick={() => step(-1)}><ArrowRight size={18} className="flip-b" /></button>
          <button type="button" aria-label={lang === "ar" ? "التالي" : "Next"} onClick={() => step(1)}><ArrowRight size={18} className="flip" /></button>
        </div>
      </div>
      <div className="sc-row" ref={row}>
        {t.cards.map(([n, title, ix, layer], i) => (
          <article key={n} className="sc-card">
            <img src={img("base")} alt="" aria-hidden loading="lazy" />
            <img className="sc-lay" src={img(layer)} alt="" aria-hidden loading="lazy" style={{ animationName: `sc-path${i % 3}`, animationDuration: `${7 + i * 1.3}s` }} />
            <div className="sc-lock" dir="ltr"><span>AgroSyntra</span><i /><span>{ix}</span></div>
            <div className="sc-t"><small>{n}</small><b>{title}</b></div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function StoryEnd({ lang, links }: { lang: "en" | "ar"; links: StoryLinks }) {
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
