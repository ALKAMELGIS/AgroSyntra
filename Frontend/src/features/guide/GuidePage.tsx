import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { currentLang } from "@/lib/i18n";
import { imageUrl, releaseImageUrl, type FieldT, type Observation } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { date } from "@/lib/format";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { INDEX_GROUPS, INDEX_INFO, indexClasses, indexFamily, indexRampCss, observationImage, observationMapReady, pickBestObservation, type FieldIndex } from "@/features/fields/indices";
import { GROUP_AR, L, LEAD, PARTS, STEPS, TODO, WHAT, fmt } from "./guideData";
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

function Page({ kick, title, children, no }: { kick?: string; title?: string; children?: ReactNode; no?: number }) {
  const ar = currentLang() === "ar";
  return (
    <div className="bk-page">
      {kick && <span className="bk-kick">{kick}</span>}
      {title && <h2 className="bk-title">{title}</h2>}
      {children}
      {no != null && <span className="bk-no">{no.toLocaleString(ar ? "ar" : "en")}</span>}
    </div>
  );
}

/** Chapter 2's real picture: one of the user's own fields in the chosen index, from its latest clear image. */
function RealIndex({ fields, fieldId, setFieldId, ix, contrast }: { fields: FieldT[]; fieldId: string | null; setFieldId: (id: string) => void; ix: FieldIndex; contrast: boolean }) {
  const field = fields.find((f) => f.id === fieldId) ?? fields[0];
  const obs = useApi<Observation[]>(field ? `/fields/${field.id}/observations?index=${ix}` : null, [field?.id, ix], { cache: true });
  const cur = pickBestObservation(obs.data, ix);
  const src = useImage(cur && observationMapReady(cur) ? observationImage(cur, contrast) : null);
  if (!field) return <div className="bk-empty">{L("Draw a field first: its own image will appear here.", "ارسم حقلاً أولاً: ستظهر صورته هنا.")}</div>;
  return (
    <div className="bk-real">
      <label className="bk-select">
        <span className="sr-only">{L("Field", "الحقل")}</span>
        <select value={field.id} onChange={(e) => setFieldId(e.target.value)}>{fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
      </label>
      <div className="bk-map">
        <FieldScenePreview field={field} label={`${INDEX_INFO[ix].label}${cur ? ` · ${date(cur.date)}` : ""}`} overlayUrl={src} corners={cur && observationMapReady(cur) ? cur.corners : null}
          ramp={indexRampCss(ix, contrast)} rampLabels={contrast ? ["Min", "Max"] : INDEX_INFO[ix].range} showLegend overlayOpacity={1}
          placeholder={obs.loading || (cur && !src) ? <span className="spinner" /> : undefined}
          emptyText={!obs.loading && !cur ? L("No clear image of this field yet", "لا توجد صورة صافية لهذا الحقل بعد") : undefined} />
      </div>
      <span className="bk-note">{L("Your field, the latest clear image", "حقلك، آخر صورة صافية")}</span>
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
  const wide = useWide();
  const fields = useApi<FieldT[]>("/fields", [], { cache: true });
  const group = INDEX_INFO[ix].group;
  const cl = useMemo(() => indexClasses(ix) ?? [], [ix]);
  const fam = indexFamily(ix);
  const todo = TODO[group];
  const n = (k: number) => k.toLocaleString(ar ? "ar" : "en");

  // the pages, in reading order (on a wide screen: 0 is the cover, then two by two)
  const chapters: [string, string, number][] = [["Reading the map", "قراءة الخريطة", 2], ["Your field in colours", "حقلك بالألوان", 3], ["Contrast or classes", "التباين أو الفئات", 5],
    ["Water and irrigation", "الماء والري", 6], ["Every part of the app", "كل أقسام النظام", 7], ["A season, step by step", "الموسم خطوة بخطوة", 9], ["Words used", "المصطلحات", 11]];
  const pages: ReactNode[] = [
    <div className="bk-page bk-cover" key="cover">
      <span className="bk-kick">AgroSyntra</span>
      <h1>{L("The field book", "كتاب الحقل")}</h1>
      <p>{L("How to read your fields from space, in plain words", "كيف تقرأ حقولك من الفضاء، بكلمات بسيطة")}</p>
      <svg viewBox="0 0 180 180" className="bk-cover-art" aria-hidden><circle cx="90" cy="90" r="80" fill="none" stroke="#A9CDB8" strokeWidth="1.5" /><circle cx="90" cy="90" r="56" fill="#91CF60" opacity=".85" /><path d="M60 70 C85 55 120 62 132 90 C110 96 85 90 62 96Z" fill="#1A9850" /><path d="M52 104 C70 98 82 118 76 132 C62 132 52 120 52 104Z" fill="#FC8D59" /></svg>
      <button type="button" className="bk-open" onClick={() => go(1)}>{L("Open the book", "افتح الكتاب")}</button>
    </div>,
    <Page key="toc" kick={L("Contents", "المحتويات")} title={L("Seven chapters", "سبعة فصول")} no={1}>
      <ol className="bk-toc">{chapters.map(([en, a, p], i) => <li key={en}><button type="button" onClick={() => go(p)}><b>{n(i + 1)}</b><span>{ar ? a : en}</span><i>{n(p)}</i></button></li>)}</ol>
    </Page>,
    <Page key="map" kick={`${L("Chapter", "الفصل")} ${n(1)}`} title={L("Reading the map", "قراءة الخريطة")} no={2}>
      <p className="bk-txt">{L("Every few days a satellite photographs your fields. Each 10 m square gets a colour.", "كل بضعة أيام يصوّر قمر صناعي حقولك، ويأخذ كل مربع 10 م لوناً.")}</p>
      <svg viewBox="0 0 320 200" className="bk-art" role="img" aria-label={L("A field with its parts numbered", "حقل بأجزائه المرقّمة")}>
        <rect width="320" height="200" rx="10" fill="#B9A98A" /><circle cx="160" cy="96" r="78" fill="#FEE08B" stroke="#fff" strokeWidth="3" /><path d="M110 56 C140 40 190 48 214 80 C190 88 160 82 130 90Z" fill="#91CF60" /><path d="M126 120 C150 112 190 120 198 140 C175 156 145 152 126 140Z" fill="#1A9850" />
        {[[218, 34, 1], [160, 96, 2], [40, 182, 3]].map(([x, y, k]) => <g key={k}><circle cx={x} cy={y} r={12} fill="#167046" /><text x={x} y={y + 5} textAnchor="middle" fontSize="13" fill="#fff">{k}</text></g>)}
      </svg>
      <ol className="bk-points">
        <li><b>{L("The outline", "الحدود")}</b> {L("Tap it to open the field.", "اضغط عليها لفتح الحقل.")}</li>
        <li><b>{L("The colours", "الألوان")}</b> {L("One for each 10 m square. Grey is cloud.", "لون لكل مربع 10 م. الرمادي غيوم.")}</li>
        <li><b>{L("The legend", "المفتاح")}</b> {L("Tap a colour to see only that part and its hectares.", "اضغط على لون لترى ذلك الجزء وهكتاراته.")}</li>
      </ol>
    </Page>,
    <Page key="real" kick={`${L("Chapter", "الفصل")} ${n(2)}`} title={L("Your field in colours", "حقلك بالألوان")} no={3}>
      <div className="bk-tabs" role="tablist" aria-label={L("Index families", "عائلات المؤشرات")}>
        {groups.map((g) => <button key={g.id} type="button" role="tab" aria-selected={g.id === group} onClick={() => setIx(LEAD[g.id] ?? g.indices[0])}>{ar ? GROUP_AR[g.id] : g.label}</button>)}
      </div>
      <RealIndex fields={fields.data ?? []} fieldId={fieldId} setFieldId={setFieldId} ix={ix} contrast={contrast} />
    </Page>,
    <Page key="classes" kick={ar ? fam.ar : fam.en} title={INDEX_INFO[ix].label} no={4}>
      <p className="bk-txt">{WHAT[ix] ? L(...WHAT[ix]!) : INDEX_INFO[ix].desc}</p>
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
      <div className="bk-others">{groups.find((g) => g.id === group)!.indices.slice(0, 8).map((k) => <button key={k} type="button" aria-pressed={k === ix} onClick={() => setIx(k)}>{INDEX_INFO[k].label}</button>)}</div>
    </Page>,
    <Page key="modes" kick={`${L("Chapter", "الفصل")} ${n(3)}`} title={L("Contrast or classes", "التباين أو الفئات")} no={5}>
      <div className="bk-box"><b>{L("Contrast, the default", "التباين، الافتراضي")}</b><p>{L("The colours spread over this field's own values: the weakest part is red, the strongest green. Use it to find where to go and look.", "تتوزع الألوان على قيم الحقل نفسه: الأضعف أحمر والأقوى أخضر. استخدمه لتعرف أين تذهب وتتحقق.")}</p></div>
      <div className="bk-box"><b>{L("Classes", "الفئات")}</b><p>{L("Fixed values for every field and date: a colour always means the same number. Use it to compare fields, or one field over the season.", "قيم ثابتة لكل حقل وتاريخ: اللون يعني الرقم نفسه دائماً. استخدمه لمقارنة الحقول، أو حقل واحد عبر الموسم.")}</p></div>
      <p className="bk-txt">{L("Try both on the previous page: the same image, two readings.", "جرّب الاثنين في الصفحة السابقة: الصورة نفسها بقراءتين.")}</p>
    </Page>,
    <Page key="water" kick={`${L("Chapter", "الفصل")} ${n(4)}`} title={L("Water and irrigation", "الماء والري")} no={6}>
      <p className="bk-txt">{L("The blue line is the water in the soil. Water the field before it falls under the red line.", "الخط الأزرق هو الماء في التربة. اسقِ الحقل قبل أن ينزل تحت الخط الأحمر.")}</p>
      <svg viewBox="0 0 420 180" className="bk-art" role="img" aria-label={L("Soil water falling towards the irrigation line", "ماء التربة ينزل نحو حد الري")} style={{ direction: "ltr" }}>
        <rect x="0" y="110" width="420" height="70" fill="#B42318" opacity=".06" /><line x1="0" y1="110" x2="420" y2="110" stroke="#B42318" strokeDasharray="5 5" />
        <path d="M10 30 L70 42 L130 56 L190 70 L250 86 L310 100" stroke="#2E7FC0" strokeWidth="3" fill="none" /><path d="M310 100 L360 114 L410 126" stroke="#2E7FC0" strokeWidth="3" fill="none" strokeDasharray="6 5" />
        <circle cx="310" cy="100" r="5" fill="#2E7FC0" />
      </svg>
      <ul className="bk-keys"><li><i style={{ background: "#2E7FC0" }} />{L("Soil water; the dashed part is the forecast", "ماء التربة؛ الجزء المتقطع توقعات")}</li><li><i style={{ background: "#B42318" }} />{L("Irrigation line", "حد الري")}</li></ul>
      <Link to="/fields" className="bk-link">{L("Open a field ▸ Irrigation", "افتح حقلاً ▸ الري")} <ArrowUpRight size={14} aria-hidden /></Link>
    </Page>,
    <Page key="parts" kick={`${L("Chapter", "الفصل")} ${n(5)}`} title={L("Every part of the app", "كل أقسام النظام")} no={7}>
      <div className="bk-parts" role="tablist" aria-label={L("Parts of the app", "أقسام النظام")}>
        {PARTS.map((p, i) => <button key={p.n[0]} type="button" role="tab" aria-selected={i === part} onClick={() => setPart(i)}><span aria-hidden>{p.icon}</span>{L(...p.n)}</button>)}
      </div>
    </Page>,
    <Page key="part" kick={PARTS[part].g === "field" ? L("Inside a field", "داخل الحقل") : PARTS[part].g === "reports" ? L("Reports and comparisons", "التقارير والمقارنات") : L("Main parts", "الأقسام الرئيسية")} title={L(...PARTS[part].n)} no={8}>
      <p className="bk-txt">{L(...PARTS[part].what)}</p>
      <ol className="bk-how">{PARTS[part].how.map((h, i) => <li key={i}><b>{n(i + 1)}</b>{L(...h)}</li>)}</ol>
      <Link to={PARTS[part].to} className="bk-cta">{L(`Open ${PARTS[part].n[0]}`, `افتح ${PARTS[part].n[1]}`)} <ArrowRight size={15} aria-hidden className="bk-flip" /></Link>
    </Page>,
    <Page key="steps" kick={`${L("Chapter", "الفصل")} ${n(6)}`} title={L("A season, step by step", "الموسم خطوة بخطوة")} no={9}>
      <ol className="bk-steps">{STEPS.map((x, i) => <li key={i}><button type="button" aria-current={i === step ? "step" : undefined} className={i < step ? "is-done" : ""} onClick={() => setStep(i)}><b>{n(i + 1)}</b><span>{L(...x.t)}<small>{L(...x.s)}</small></span></button></li>)}</ol>
    </Page>,
    <Page key="step" kick={`${L("Step", "الخطوة")} ${n(step + 1)}`} title={L(...STEPS[step].t)} no={10}>
      <div className="bk-step-art" aria-hidden>{STEPS[step].icon}</div>
      <p className="bk-txt">{L(...STEPS[step].b)}</p>
      <div className="bk-row"><Link to={STEPS[step].to} className="bk-cta">{L(...STEPS[step].cta)} <ArrowRight size={15} aria-hidden className="bk-flip" /></Link>
        {step < STEPS.length - 1 && <button type="button" className="bk-ghost" onClick={() => setStep(step + 1)}>{L("Next step", "الخطوة التالية")}</button>}</div>
    </Page>,
    <Page key="words" kick={`${L("Chapter", "الفصل")} ${n(7)}`} title={L("Words used", "المصطلحات")} no={11}>
      <dl className="bk-words">
        <dt>{L("Location ID", "رمز الموقع")}</dt><dd>{L("LOC-0001: one code for each field, used everywhere.", "LOC-0001: رمز لكل حقل يُستخدم في كل مكان.")}</dd>
        <dt>{L("Clear image", "صورة صافية")}</dt><dd>{L("A date when clouds cover little of the field.", "تاريخ تغطي فيه الغيوم جزءاً صغيراً من الحقل.")}</dd>
        <dt>{L("Irrigation line", "حد الري")}</dt><dd>{L("The soil water level below which the crop suffers.", "مستوى ماء التربة الذي يعاني المحصول تحته.")}</dd>
        <dt>{L("Hectares per class", "هكتارات الفئة")}</dt><dd>{L("Tap colours in a legend to add up their area.", "اضغط ألواناً في المفتاح لتجمع مساحتها.")}</dd>
      </dl>
    </Page>,
    <Page key="ask" no={12}>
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
  const hits = q.trim().length > 1 ? groups.flatMap((g) => g.indices).filter((k) => `${INDEX_INFO[k].label} ${INDEX_INFO[k].desc}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const leaves = Math.ceil(pages.length / 2);

  return (
    <div className="bk" data-no-i18n>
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
