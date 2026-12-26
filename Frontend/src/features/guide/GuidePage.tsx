import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, MessagesSquare, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { currentLang } from "@/lib/i18n";
import { imageUrl, releaseImageUrl, type FieldT, type Observation } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { date } from "@/lib/format";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { INDEX_GROUPS, INDEX_INFO, indexClasses, indexFamily, indexRampCss, observationImage, observationMapReady, pickBestObservation, type FieldIndex } from "@/features/fields/indices";
import { ABOUT, STAGES } from "./indexAbout";
import { GROUP_AR, L, LEAD, PARTS, STEPS, TODO, WHAT, fmt } from "./guideData";
import { GuideAsk } from "./GuideAsk";
import { UnitPages, WaterFigure } from "./GuideUnits";
import "./guide.css";

/** An image from the server (authorised), as an object URL. */
function useImage(path: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => setSrc(null));
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return src;
}

/** A page laid out as an illustrated field book: its number in a green square beside the unit, a large title with
 *  one word marked, a line under it, then the page's figure and its numbered notes. */
function Page({ kick, title, hl, sub, children, no }: { kick?: string; title?: string; hl?: string; sub?: string; children?: ReactNode; no?: number }) {
  const ar = currentLang() === "ar";
  const parts = title && hl && title.includes(hl) ? title.split(hl) : null;
  return (
    <div className="bk-page">
      {(kick || no != null) && (
        <div className="bk-head">
          {no != null && <span className="bk-num num">{no.toLocaleString(ar ? "ar" : "en")}</span>}
          <span className="bk-unit">{kick && <b>{kick}</b>}<small>{L("AgroSyntra field book", "كتاب الحقل · AgroSyntra")}</small></span>
        </div>
      )}
      {title && <h2 className="bk-title">{parts ? <>{parts[0]}<mark>{hl}</mark>{parts.slice(1).join(hl)}</> : title}</h2>}
      {sub && <p className="bk-sub">{sub}</p>}
      {children}
      {no != null && <span className="bk-no">{no.toLocaleString(ar ? "ar" : "en")}</span>}
    </div>
  );
}

/** The numbered notes under a figure: a green number, a short title, one line. */
function Notes({ items }: { items: [string, string][] }) {
  const ar = currentLang() === "ar";
  return (
    <ol className="bk-notes">
      {items.map(([t, d], i) => <li key={t}><b className="num">{(i + 1).toLocaleString(ar ? "ar" : "en")}</b><span><strong>{t}</strong>{d}</span></li>)}
    </ol>
  );
}

/** A green number placed on a figure. */
const Pin = ({ n, x, y }: { n: number; x: string; y: string }) => <span className="bk-pin num" style={{ left: x, top: y }} aria-hidden>{n.toLocaleString(currentLang() === "ar" ? "ar" : "en")}</span>;

/** One of the user's own fields in an index, from its latest clear image, on the real satellite map. */
function FieldIndexPreview({ field, ix, contrast, label }: { field: FieldT; ix: FieldIndex; contrast: boolean; label?: string }) {
  const obs = useApi<Observation[]>(`/fields/${field.id}/observations?index=${ix}`, [field.id, ix], { cache: true });
  const cur = pickBestObservation(obs.data, ix);
  const src = useImage(cur && observationMapReady(cur) ? observationImage(cur, contrast) : null);
  return (
    <FieldScenePreview field={field} label={label ?? `${INDEX_INFO[ix].label}${cur ? ` · ${date(cur.date)}` : ""}`} overlayUrl={src} corners={cur && observationMapReady(cur) ? cur.corners : null}
      ramp={indexRampCss(ix, contrast)} rampLabels={contrast ? ["Min", "Max"] : INDEX_INFO[ix].range} showLegend overlayOpacity={1}
      placeholder={obs.loading || (cur && !src) ? <span className="spinner" /> : undefined}
      emptyText={!obs.loading && !cur ? L("No clear image of this field yet", "لا توجد صورة صافية لهذا الحقل بعد") : undefined} />
  );
}

/** Chapter 2's real picture: one of the user's own fields in the chosen index, from its latest clear image. */
function RealIndex({ fields, fieldId, setFieldId, ix, contrast }: { fields: FieldT[]; fieldId: string | null; setFieldId: (id: string) => void; ix: FieldIndex; contrast: boolean }) {
  const field = fields.find((f) => f.id === fieldId) ?? fields[0];
  if (!field) return <div className="bk-empty">{L("Draw a field first: its own image will appear here.", "ارسم حقلاً أولاً: ستظهر صورته هنا.")}</div>;
  return (
    <div className="bk-real">
      <label className="bk-select">
        <span className="sr-only">{L("Field", "الحقل")}</span>
        <select value={field.id} onChange={(e) => setFieldId(e.target.value)}>{fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
      </label>
      <div className="bk-map"><FieldIndexPreview field={field} ix={ix} contrast={contrast} /></div>
      <span className="bk-note">{L("Your field, the latest clear image", "حقلك، آخر صورة صافية")}</span>
    </div>
  );
}

/** A unit's figure from the user's own field (its real image in an index) with the page's green numbers on it; a
 *  drawing only when there is no field yet. */
export type RealFigFn = (ix: FieldIndex, pins: [number, string, string][], fallback: ReactNode) => ReactNode;
function RealFig({ field, ix, contrast, pins }: { field: FieldT; ix: FieldIndex; contrast: boolean; pins: [number, string, string][] }) {
  return (
    <div className="bk-fig bk-fig--real">
      <div className="bk-map"><FieldIndexPreview field={field} ix={ix} contrast={contrast} /></div>
      {pins.map(([k, x, y]) => <span key={k} className="bk-pin num" style={{ left: x, top: y }} aria-hidden>{k.toLocaleString(currentLang() === "ar" ? "ar" : "en")}</span>)}
    </div>
  );
}

/** The guide as a book: pages turn in 3D on wide screens (two at a time), one page slides on phones. Its index
 *  chapter shows the user's own field in the chosen index, with the classes and what to do beside it. */
export default function GuidePage() {
  const ar = currentLang() === "ar";
  const [params] = useSearchParams();
  const groups = INDEX_GROUPS.filter((g) => g.indices.length);
  const fromUrl = params.get("ix") as FieldIndex | null;
  const [ix, setIx] = useState<FieldIndex>(fromUrl && INDEX_INFO[fromUrl] ? fromUrl : "ndvi");
  const [contrast, setContrast] = useState(true);
  const [fieldId, setFieldId] = useState<string | null>(null);
  const [part, setPart] = useState(0);
  const [step, setStep] = useState(0);
  const [q, setQ] = useState("");
  const [asking, setAsking] = useState(false);
  const wide = useWide();
  const fields = useApi<FieldT[]>("/fields", [], { cache: true });
  const group = INDEX_INFO[ix].group;
  const cl = useMemo(() => indexClasses(ix) ?? [], [ix]);
  const fam = indexFamily(ix);
  const todo = TODO[group];
  const n = (k: number) => k.toLocaleString(ar ? "ar" : "en");

  // the pages, in reading order (on a wide screen: 0 is the cover, then two by two)
  const chapters: [string, string, number][] = [["Reading the map", "قراءة الخريطة", 2], ["Your field in colours", "حقلك بالألوان", 3], ["Contrast or classes", "التباين أو الفئات", 5],
    ["Water and irrigation", "الماء والري", 6], ["Prescription maps", "خرائط الوصفات", 7], ["Machinery", "الآليات", 8], ["Reports", "التقارير", 9], ["Problems and fixes", "المشاكل وحلولها", 10],
    ["Every part of the app", "كل أقسام النظام", 11], ["A season, step by step", "الموسم خطوة بخطوة", 13], ["Words used", "المصطلحات", 15]];
  const figField = (fields.data ?? []).find((f) => f.id === fieldId) ?? fields.data?.[0];
  const real: RealFigFn = (k, pins, fallback) => (figField ? <RealFig field={figField} ix={k} contrast={contrast} pins={pins} /> : fallback);
  const pages: ReactNode[] = [
    <div className="bk-page bk-cover" key="cover">
      <span className="bk-kick">AgroSyntra</span>
      <h1>{L("The field book", "كتاب الحقل")}</h1>
      <p>{L("How to read your fields from space, in plain words", "كيف تقرأ حقولك من الفضاء، بكلمات بسيطة")}</p>
      <svg viewBox="0 0 180 180" className="bk-cover-art" aria-hidden><circle cx="90" cy="90" r="80" fill="none" stroke="#A9CDB8" strokeWidth="1.5" /><circle cx="90" cy="90" r="56" fill="#91CF60" opacity=".85" /><path d="M60 70 C85 55 120 62 132 90 C110 96 85 90 62 96Z" fill="#1A9850" /><path d="M52 104 C70 98 82 118 76 132 C62 132 52 120 52 104Z" fill="#FC8D59" /></svg>
      <button type="button" className="bk-open" onClick={() => go(1)}>{L("Open the book", "افتح الكتاب")}</button>
    </div>,
    <Page key="toc" kick={L("Contents", "المحتويات")} title={L("Eleven units", "إحدى عشرة وحدة")} no={1}>
      <ol className="bk-toc">{chapters.map(([en, a, p], i) => <li key={en}><button type="button" onClick={() => go(p)}><b>{n(i + 1)}</b><span>{ar ? a : en}</span><i>{n(p)}</i></button></li>)}</ol>
    </Page>,
    <Page key="map" kick={`${L("Unit", "الوحدة")} ${n(1)} · ${L("Reading the map", "قراءة الخريطة")}`} title={L("Reading the map", "قراءة الخريطة")} hl={L("map", "الخريطة")}
      sub={L("Every few days a satellite photographs your fields. Each 10 m square gets a colour.", "كل بضعة أيام يصوّر قمر صناعي حقولك، ويأخذ كل مربع 10 م لوناً.")} no={2}>
      {real("ndvi", [[1, "64%", "30%"], [2, "50%", "50%"], [3, "16%", "88%"]], <>
      <div className="bk-fig">
        <svg viewBox="0 0 320 200" className="bk-art" role="img" aria-label={L("A field with its parts numbered", "حقل بأجزائه المرقّمة")}>
          <defs><pattern id="bk-rows" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(-28)"><rect width="12" height="12" fill="#3E5A35" /><rect width="6" height="12" fill="#466640" /></pattern></defs>
          <rect width="320" height="200" fill="url(#bk-rows)" /><circle cx="160" cy="100" r="78" fill="#FEE08B" stroke="#fff" strokeWidth="3" /><path d="M110 60 C140 44 190 52 214 84 C190 92 160 86 130 94Z" fill="#91CF60" /><path d="M126 124 C150 116 190 124 198 144 C175 160 145 156 126 144Z" fill="#1A9850" /><path d="M92 92 C104 84 116 96 112 112 C100 116 90 106 92 92Z" fill="#FC8D59" />
          <rect x="12" y="40" width="8" height="120" rx="4" fill="#fff" /><rect x="12" y="40" width="8" height="24" rx="4" fill="#1A9850" /><rect x="12" y="64" width="8" height="24" fill="#91CF60" /><rect x="12" y="88" width="8" height="24" fill="#FEE08B" /><rect x="12" y="112" width="8" height="24" fill="#FC8D59" /><rect x="12" y="136" width="8" height="24" rx="4" fill="#D73027" />
        </svg>
        <Pin n={1} x="74%" y="12%" /><Pin n={2} x="50%" y="40%" /><Pin n={3} x="7%" y="84%" />
      </div>
      </>)}
      <Notes items={[[L("The outline", "الحدود"), L("Tap it to open the field.", "اضغط عليها لفتح الحقل.")], [L("The colours", "الألوان"), L("One for each 10 m square. Grey is cloud.", "لون لكل مربع 10 م. الرمادي غيوم.")], [L("The scale", "المقياس"), L("Tap a colour to see only that part and its hectares.", "اضغط على لون لترى ذلك الجزء وهكتاراته.")]]} />
    </Page>,
    <Page key="real" kick={`${L("Unit", "الوحدة")} ${n(2)} · ${L("Your own field", "حقلك أنت")}`} title={L("Your field in colours", "حقلك بالألوان")} hl={L("colours", "بالألوان")} no={3}>
      <div className="bk-tabs" role="tablist" aria-label={L("Index families", "عائلات المؤشرات")}>
        {groups.map((g) => <button key={g.id} type="button" role="tab" aria-selected={g.id === group} onClick={() => setIx(LEAD[g.id] ?? g.indices[0])}>{ar ? GROUP_AR[g.id] : g.label}</button>)}
      </div>
      <RealIndex fields={fields.data ?? []} fieldId={fieldId} setFieldId={setFieldId} ix={ix} contrast={contrast} />
      <Notes items={[[L("The scale", "المقياس"), contrast ? L("Low to high on this field's own values.", "من الأدنى إلى الأعلى على قيم الحقل نفسه.") : L("Fixed values: a colour is always the same number.", "قيم ثابتة: اللون هو الرقم نفسه دائماً.")],
        [L("The date", "التاريخ"), L("The clear image the colours come from.", "الصورة الصافية التي جاءت منها الألوان.")]]} />
    </Page>,
    <Page key="classes" kick={ar ? fam.ar : fam.en} title={INDEX_INFO[ix].label} no={4}>
      <p className="bk-txt bk-easy">{ABOUT[ix] ? L(...ABOUT[ix]!.easy) : WHAT[ix] ? L(...WHAT[ix]!) : INDEX_INFO[ix].desc}</p>
      {ABOUT[ix] && <>
        <div className="bk-when" aria-label={L("When to use it", "متى تستخدمه")}>
          <b>{L("When to use it", "متى تستخدمه")}</b>
          <ol>{STAGES.map((s) => <li key={s.id} data-on={ABOUT[ix]!.st.includes(s.id) || undefined}>{L(...s.t)}</li>)}</ol>
        </div>
        <details className="bk-sci">
          <summary>{L("The science", "التفسير العلمي")}</summary>
          <p>{L(...ABOUT[ix]!.sci)}</p>
          <code dir="ltr">{INDEX_INFO[ix].label} = {INDEX_INFO[ix].formula}</code>
        </details>
      </>}
      <div className="bk-seg" role="radiogroup" aria-label={L("Colour mode", "نمط الألوان")}>
        <button type="button" role="radio" aria-checked={contrast} onClick={() => setContrast(true)}>{L("Contrast", "التباين")}</button>
        <button type="button" role="radio" aria-checked={!contrast} onClick={() => setContrast(false)}>{L("Classes", "الفئات")}</button>
      </div>
      <ul className="bk-classes">
        {cl.map((c, i) => ({ c, i })).reverse().map(({ c, i }) => (
          <li key={c.color}><i style={{ background: c.color }} /><div><b>{contrast ? `${L("Class", "فئة")} ${n(i + 1)}` : ar ? c.ar : c.en}</b>{todo?.[i] && <span>{L(...todo[i])}</span>}</div>
            {!contrast && <span className="num" dir="ltr">{c.lo == null ? `< ${fmt(c.hi!)}` : c.hi == null ? `≥ ${fmt(c.lo)}` : `${fmt(c.lo)} – ${fmt(c.hi)}`}</span>}</li>
        ))}
      </ul>
      <div className="bk-others">{groups.find((g) => g.id === group)!.indices.map((k) => <button key={k} type="button" aria-pressed={k === ix} onClick={() => setIx(k)}>{INDEX_INFO[k].label}</button>)}</div>
    </Page>,
    <Page key="modes" kick={`${L("Unit", "الوحدة")} ${n(3)}`} title={L("Contrast or classes", "التباين أو الفئات")} hl={L("Contrast", "التباين")} sub={L("The same image, two readings.", "الصورة نفسها، بقراءتين.")} no={5}>
      <div className="bk-box"><b>{L("Contrast, the default", "التباين، الافتراضي")}</b><p>{L("The colours spread over this field's own values: the weakest part is red, the strongest green. Use it to find where to go and look.", "تتوزع الألوان على قيم الحقل نفسه: الأضعف أحمر والأقوى أخضر. استخدمه لتعرف أين تذهب وتتحقق.")}</p></div>
      <div className="bk-box"><b>{L("Classes", "الفئات")}</b><p>{L("Fixed values for every field and date: a colour always means the same number. Use it to compare fields, or one field over the season.", "قيم ثابتة لكل حقل وتاريخ: اللون يعني الرقم نفسه دائماً. استخدمه لمقارنة الحقول، أو حقل واحد عبر الموسم.")}</p></div>
      <p className="bk-txt">{L("Try both on the previous page: the same image, two readings.", "جرّب الاثنين في الصفحة السابقة: الصورة نفسها بقراءتين.")}</p>
    </Page>,
    <Page key="water" kick={`${L("Unit", "الوحدة")} ${n(4)}`} title={L("Water and irrigation", "الماء والري")} hl={L("Water", "الماء")} sub={L("From what the crop uses to when to irrigate.", "من استهلاك المحصول إلى موعد الري.")} no={6}>
      <WaterFigure />
      <Link to="/fields" className="bk-link">{L("Open a field ▸ Irrigation", "افتح حقلاً ▸ الري")} <ArrowUpRight size={14} aria-hidden /></Link>
    </Page>,
    ...UnitPages({ Page, n, real }),
    <Page key="parts" kick={`${L("Unit", "الوحدة")} ${n(9)}`} title={L("Every part of the app", "كل أقسام النظام")} hl={L("part", "أقسام")} no={11}>
      <div className="bk-parts" role="tablist" aria-label={L("Parts of the app", "أقسام النظام")}>
        {PARTS.map((p, i) => <button key={p.n[0]} type="button" role="tab" aria-selected={i === part} onClick={() => setPart(i)}><span aria-hidden>{p.icon}</span>{L(...p.n)}</button>)}
      </div>
    </Page>,
    <Page key="part" kick={PARTS[part].g === "field" ? L("Inside a field", "داخل الحقل") : PARTS[part].g === "reports" ? L("Reports and comparisons", "التقارير والمقارنات") : L("Main parts", "الأقسام الرئيسية")} title={L(...PARTS[part].n)} no={12}>
      <p className="bk-txt">{L(...PARTS[part].what)}</p>
      <ol className="bk-how">{PARTS[part].how.map((h, i) => <li key={i}><b>{n(i + 1)}</b>{L(...h)}</li>)}</ol>
      <Link to={PARTS[part].to} className="bk-cta">{L(`Open ${PARTS[part].n[0]}`, `افتح ${PARTS[part].n[1]}`)} <ArrowRight size={15} aria-hidden className="bk-flip" /></Link>
    </Page>,
    <Page key="steps" kick={`${L("Unit", "الوحدة")} ${n(10)}`} title={L("A season, step by step", "الموسم خطوة بخطوة")} hl={L("step by step", "خطوة بخطوة")} no={13}>
      <ol className="bk-steps">{STEPS.map((x, i) => <li key={i}><button type="button" aria-current={i === step ? "step" : undefined} className={i < step ? "is-done" : ""} onClick={() => setStep(i)}><b>{n(i + 1)}</b><span>{L(...x.t)}<small>{L(...x.s)}</small></span></button></li>)}</ol>
    </Page>,
    <Page key="step" kick={`${L("Step", "الخطوة")} ${n(step + 1)}`} title={L(...STEPS[step].t)} no={14}>
      <div className="bk-step-art" aria-hidden>{STEPS[step].icon}</div>
      <p className="bk-txt">{L(...STEPS[step].b)}</p>
      <div className="bk-row"><Link to={STEPS[step].to} className="bk-cta">{L(...STEPS[step].cta)} <ArrowRight size={15} aria-hidden className="bk-flip" /></Link>
        {step < STEPS.length - 1 && <button type="button" className="bk-ghost" onClick={() => setStep(step + 1)}>{L("Next step", "الخطوة التالية")}</button>}</div>
    </Page>,
    <Page key="words" kick={`${L("Unit", "الوحدة")} ${n(11)}`} title={L("Words used", "المصطلحات")} no={15}>
      <dl className="bk-words">
        <dt>{L("Location ID", "رمز الموقع")}</dt><dd>{L("LOC-0001: one code for each field, used everywhere.", "LOC-0001: رمز لكل حقل يُستخدم في كل مكان.")}</dd>
        <dt>{L("Clear image", "صورة صافية")}</dt><dd>{L("A date when clouds cover little of the field.", "تاريخ تغطي فيه الغيوم جزءاً صغيراً من الحقل.")}</dd>
        <dt>{L("Irrigation line", "حد الري")}</dt><dd>{L("The soil water level below which the crop suffers.", "مستوى ماء التربة الذي يعاني المحصول تحته.")}</dd>
        <dt>{L("Hectares per class", "هكتارات الفئة")}</dt><dd>{L("Tap colours in a legend to add up their area.", "اضغط ألواناً في المفتاح لتجمع مساحتها.")}</dd>
      </dl>
    </Page>,
    <Page key="ask" no={16}>
      <div className="bk-end"><BookOpen size={28} aria-hidden /><b>{L("Still unsure?", "ما زلت غير متأكد؟")}</b><p className="bk-txt">{L("Ask the advisor about any colour on your map.", "اسأل المستشار عن أي لون على خريطتك.")}</p>
        <Link to="/assistant" className="bk-cta">{L("Ask the advisor", "اسأل المستشار")}</Link></div>
    </Page>,
    <div className="bk-page bk-cover bk-back" key="back"><span className="bk-kick">AgroSyntra</span></div>,
  ];
  const last = pages.length - 1;
  // where the book is: on a wide screen a "spread" k shows pages 2k-1 and 2k (k = 0: the closed cover)
  const [at, setAt] = useState(() => (fromUrl ? 3 : 0));
  const spread = wide ? Math.ceil(at / 2) : at;
  const spreads = wide ? Math.ceil(last / 2) : last;
  function go(p: number) { setAt(Math.max(0, Math.min(last, p))); }
  const step2 = (d: number) => (wide ? go(2 * (spread + d)) : go(at + d));
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, select, textarea")) return;
      if (e.key === "ArrowRight") step2(ar ? -1 : 1); else if (e.key === "ArrowLeft") step2(ar ? 1 : -1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  // what "Ask about this page" knows: the page in view (on a wide screen the right-hand one of the spread)
  const fieldName = (fields.data ?? []).find((f) => f.id === fieldId)?.name ?? fields.data?.[0]?.name ?? L("my field", "حقلي");
  const TOPICS: Record<number, [string, string[]]> = {
    2: [L("Reading the map", "قراءة الخريطة"), [L("What does grey mean on my map?", "ماذا يعني الرمادي على خريطتي؟"), L(`Which part of ${fieldName} is weakest?`, `أي جزء من ${fieldName} هو الأضعف؟`)]],
    3: [L("Your field in colours", "حقلك بالألوان"), [L(`Why is part of ${fieldName} red?`, `لماذا جزء من ${fieldName} أحمر؟`), L(`Is ${fieldName} better than last month?`, `هل ${fieldName} أفضل من الشهر الماضي؟`)]],
    4: [INDEX_INFO[ix].label, [L(`What does ${INDEX_INFO[ix].label} tell me about ${fieldName}?`, `ماذا يخبرني ${INDEX_INFO[ix].label} عن ${fieldName}؟`), L(`What should I do where ${INDEX_INFO[ix].label} is low?`, `ماذا أفعل حيث ${INDEX_INFO[ix].label} منخفض؟`)]],
    5: [L("Contrast or classes", "التباين أو الفئات"), [L("When should I use classes instead of contrast?", "متى أستخدم الفئات بدل التباين؟")]],
    6: [L("Water and irrigation", "الماء والري"), [L(`When should I irrigate ${fieldName}?`, `متى أروي ${fieldName}؟`), L(`How much water does ${fieldName} use a day?`, `كم ماءً يستهلك ${fieldName} يومياً؟`)]],
    7: [L("Prescription maps", "خرائط الوصفات"), [L(`Does ${fieldName} need a variable rate?`, `هل يحتاج ${fieldName} معدلاً متغيراً؟`), L("How are the zones made?", "كيف تُصنع المناطق؟")]],
    8: [L("Machinery", "الآليات"), [L("How do I connect my tractors?", "كيف أربط جراراتي؟")]],
    9: [L("Reports", "التقارير"), [L(`Summarise ${fieldName} for this season`, `لخّص ${fieldName} لهذا الموسم`)]],
    10: [L("Problems and fixes", "المشاكل وحلولها"), [L(`Why is there no new image of ${fieldName}?`, `لماذا لا توجد صورة جديدة لـ ${fieldName}؟`)]],
    11: [L("Every part of the app", "كل أقسام النظام"), [L("Where do I start with a new field?", "من أين أبدأ مع حقل جديد؟")]],
    12: [L(...PARTS[part].n), [L(`How do I use ${PARTS[part].n[0]}?`, `كيف أستخدم ${PARTS[part].n[1]}؟`)]],
    13: [L("A season, step by step", "الموسم خطوة بخطوة"), [L("What should I do this week?", "ماذا أفعل هذا الأسبوع؟")]],
    14: [L(...STEPS[step].t), [L("What should I do this week?", "ماذا أفعل هذا الأسبوع؟")]],
  };
  const inView = wide ? [2 * spread, 2 * spread - 1] : [at];
  const topicAt = inView.find((k) => TOPICS[k]) ?? 3;
  const [topic, chips] = TOPICS[topicAt];
  const hits = q.trim().length > 1 ? groups.flatMap((g) => g.indices).filter((k) => `${INDEX_INFO[k].label} ${INDEX_INFO[k].desc}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const leaves = Math.ceil(pages.length / 2);

  return (
    <div className={`bk${asking ? " is-asking" : ""}`} data-no-i18n>
      <nav className="bk-contents" aria-label={L("Contents", "المحتويات")}>
        <b>{L("Contents", "المحتويات")}</b>
        <ol>{chapters.map(([en, a, p], i) => <li key={en}><button type="button" aria-current={(wide ? [2 * spread - 1, 2 * spread] : [at]).includes(p) ? "page" : undefined} onClick={() => go(p)}><span className="num">{n(i + 1)}</span>{ar ? a : en}</button></li>)}</ol>
      </nav>
      {asking && <GuideAsk key={topic} topic={topic} chips={chips} fieldId={fieldId ?? fields.data?.[0]?.id ?? null} onClose={() => setAsking(false)} />}
      <div className="bk-top">
        <div className="bk-search">
          <label className="bk-searchbox"><Search size={16} aria-hidden /><span className="sr-only">{L("Find an index", "ابحث عن مؤشر")}</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Find an index, e.g. NDMI", "ابحث عن مؤشر، مثل NDMI")} /></label>
          {hits.length > 0 && <ul className="bk-hits">{hits.map((k) => <li key={k}><button type="button" onClick={() => { setIx(k); setQ(""); go(3); }}><b>{INDEX_INFO[k].label}</b><span>{INDEX_INFO[k].desc}</span></button></li>)}</ul>}
        </div>
      </div>

      {wide ? (
        <div className={`bk-book${spread === 0 ? " is-closed" : ""}`}>
          {Array.from({ length: leaves }, (_, i) => {
            const turned = i < spread;
            return (
              <div key={i} className={`bk-leaf${turned ? " is-turned" : ""}`} style={{ zIndex: turned ? 10 + i : 100 - i }}>
                <div className="bk-face is-front" aria-hidden={turned}>{pages[i * 2]}</div>
                <div className="bk-face is-back" aria-hidden={!turned}>{pages[i * 2 + 1] ?? null}</div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bk-single"><div key={at} className="bk-sheet">{pages[at]}</div></div>
      )}

      <div className="bk-bar">
        <button type="button" aria-label={L("Previous page", "الصفحة السابقة")} onClick={() => step2(-1)} disabled={at === 0}>{ar ? <ArrowRight size={18} /> : <ArrowLeft size={18} />}</button>
        <div className="bk-dots" aria-hidden>{Array.from({ length: spreads + 1 }, (_, k) => <i key={k} className={k === spread ? "is-on" : ""} />)}</div>
        <button type="button" className="bk-ask-open" aria-pressed={asking} aria-label={L("Ask about this page", "اسأل عن هذه الصفحة")} onClick={() => setAsking(!asking)}><MessagesSquare size={16} aria-hidden /><span>{L("Ask about this page", "اسأل عن هذه الصفحة")}</span></button>
        <button type="button" className="is-next" aria-label={L("Next page", "الصفحة التالية")} onClick={() => step2(1)} disabled={wide ? spread >= spreads : at >= last}>{ar ? <ArrowLeft size={18} /> : <ArrowRight size={18} />}</button>
      </div>
    </div>
  );
}

function useWide() {
  const q = "(min-width: 980px)";
  const [w, setW] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setW(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return w;
}
