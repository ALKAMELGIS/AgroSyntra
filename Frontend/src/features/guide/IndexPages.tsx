import { useEffect, useState } from "react";
import { API_BASE, imageUrl, releaseImageUrl, type FieldT, type Observation } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { date } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import { FieldScenePreview } from "@/gis/FieldScenePreview";
import { INDEX_INFO, classOf, indexClasses, indexRampCss, observationImage, observationMapReady, pickBestObservation, type FieldIndex } from "@/features/fields/indices";
import { loadThumb, type Thumb } from "@/features/fields/sceneThumb";
import { ABOUT, QUESTIONS, STAGES, VERDICT } from "./indexAbout";
import { L, TODO, fmt } from "./guideData";

/** An image from the server (authorised), as an object URL. */
export function useImage(path: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => setSrc(null));
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return src;
}

/** The field's images in one index, oldest first, one per date, with a value. */
export function useFieldObs(field: FieldT | undefined, ix: FieldIndex) {
  const obs = useApi<Observation[]>(field ? `/fields/${field.id}/observations?index=${ix}` : null, [field?.id, ix], { cache: true });
  const list = (obs.data ?? []).filter((o) => (!o.index || o.index === ix) && o.mean != null).sort((a, b) => a.date.localeCompare(b.date))
    .filter((o, i, a) => i === a.length - 1 || a[i + 1].date !== o.date)
    .slice(-12); // this season: the last twelve clear images
  return { obs, list };
}

/** The image shown: the date picked on the season line, else the latest clear one. */
export function shownObs(data: Observation[] | undefined, list: Observation[], ix: FieldIndex, at: string | null) {
  return (at ? list.find((o) => o.date === at) : null) ?? pickBestObservation(data, ix);
}

/** One of the user's own fields in an index on one image, on the real satellite map. */
export function FieldIndexPreview({ field, ix, contrast, at, label }: { field: FieldT; ix: FieldIndex; contrast: boolean; at?: string | null; label?: string }) {
  const { obs, list } = useFieldObs(field, ix);
  const cur = shownObs(obs.data, list, ix, at ?? null);
  const ready = !!cur && observationMapReady(cur);
  const stored = useImage(ready ? observationImage(cur!, contrast) : null);
  // no stored picture in the current colours: that date's small picture, drawn once on the server and kept
  const [thumb, setThumb] = useState<Thumb | null>(null);
  useEffect(() => {
    setThumb(null);
    if (!cur || ready || !cur.scene_id) return;
    let live = true;
    loadThumb(field.id, cur.scene_id, ix, contrast ? "relative" : "absolute").then((t) => { if (live) setThumb(t); }).catch(() => { if (live) setThumb({ url: "", corners: null }); });
    return () => { live = false; };
  }, [field.id, cur?.scene_id, ix, contrast, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const src = ready ? stored : thumb?.url || null;
  const corners = ready ? cur!.corners : thumb?.corners ?? null;
  return (
    <FieldScenePreview field={field} label={label ?? `${INDEX_INFO[ix].label}${cur ? ` · ${date(cur.date)}` : ""}`} overlayUrl={src} corners={corners as Observation["corners"]}
      ramp={indexRampCss(ix, contrast)} rampLabels={contrast ? ["Min", "Max"] : INDEX_INFO[ix].range} showLegend overlayOpacity={1}
      placeholder={obs.loading || (cur && !src && (ready || (!!cur.scene_id && !thumb))) ? <span className="spinner" /> : undefined}
      emptyText={!obs.loading && !cur ? L("No clear image of this field yet", "لا توجد صورة صافية لهذا الحقل بعد") : undefined} />
  );
}

/** The farmer's questions; each one opens the index made for it. */
export function IndexQuestions({ ix, setIx }: { ix: FieldIndex; setIx: (k: FieldIndex) => void }) {
  return (
    <div className="bk-qs" role="radiogroup" aria-label={L("What do you want to know?", "ماذا تريد أن تعرف؟")}>
      {QUESTIONS.map((q) => <button key={q.ix} type="button" role="radio" aria-checked={q.ix === ix} onClick={() => setIx(q.ix)}>{L(...q.q)}</button>)}
    </div>
  );
}

/** The field's value on the shown image and what it means on the farm, in plain words, with the stage it suits. */
export function IndexVerdict({ field, ix, at }: { field: FieldT; ix: FieldIndex; at: string | null }) {
  const ar = currentLang() === "ar";
  const { obs, list } = useFieldObs(field, ix);
  const cur = shownObs(obs.data, list, ix, at);
  if (!cur || cur.mean == null) return null;
  const c = classOf(ix, cur.mean);
  const k = c ? (indexClasses(ix) ?? []).indexOf(c) : -1;
  const say = VERDICT[ix]?.[k] ?? TODO[INDEX_INFO[ix].group]?.[k];
  const best = ABOUT[ix]?.st.map((s) => L(...STAGES.find((x) => x.id === s)!.t)).join(ar ? "، " : ", ");
  return (
    <div className="bk-verdict">
      <div className="bk-verdict-top">
        <span className="bk-verdict-v num" dir="ltr">{fmt(cur.mean)}</span>
        {c && <span className="bk-verdict-c"><i style={{ background: c.color }} />{ar ? c.ar : c.en}</span>}
        <span className="bk-verdict-d">{field.name} · {date(cur.date)}</span>
      </div>
      {say && <p>{L(...say)}</p>}
      {best && <small>{L("Most useful in", "الأنسب في")}: {best}</small>}
    </div>
  );
}

/** The field over the season: every image's value on one line; a tap on a date shows that image. */
export function IndexSeason({ field, ix, at, setAt }: { field: FieldT; ix: FieldIndex; at: string | null; setAt: (d: string) => void }) {
  const { obs, list } = useFieldObs(field, ix);
  const cur = shownObs(obs.data, list, ix, at);
  if (list.length < 2) return null;
  const W = 440, H = 150, P = 26;
  const vs = list.map((o) => o.mean!);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi - lo < 0.05) { lo -= 0.025; hi += 0.025; }
  const x = (i: number) => P + (i * (W - 2 * P)) / (list.length - 1);
  const y = (v: number) => 12 + (1 - (v - lo) / (hi - lo)) * (H - 40);
  const pts = list.map((o, i) => `${x(i)},${y(o.mean!)}`).join(" ");
  const step = Math.max(1, Math.ceil(list.length / 5));
  return (
    <div className="bk-season">
      <b>{L("Your field over the season", "حقلك عبر الموسم")}</b>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ direction: "ltr" }} role="img" aria-label={L("The field's value on each image date", "قيمة الحقل في كل تاريخ صورة")}>
        <polyline points={pts} fill="none" stroke="#1F7A45" strokeWidth="2.5" strokeLinejoin="round" />
        {list.map((o, i) => {
          const on = o.date === cur?.date;
          return (
            <g key={o.id} className="bk-season-pt" onClick={() => setAt(o.date)} role="button" aria-label={`${date(o.date)} ${fmt(o.mean!)}`}>
              <circle cx={x(i)} cy={y(o.mean!)} r="12" fill="transparent" />
              <circle cx={x(i)} cy={y(o.mean!)} r={on ? 6 : 4} fill="#1F7A45" stroke="#fff" strokeWidth={on ? 2 : 0} />
              {on && <text x={x(i)} y={y(o.mean!) - 11} textAnchor="middle" className="bk-season-v">{fmt(o.mean!)}</text>}
              {(i % step === 0 || on) && <text x={x(i)} y={H - 6} textAnchor="middle" className="bk-season-d">{date(o.date).replace(/,? \d{4}$/, "")}</text>}
            </g>
          );
        })}
      </svg>
      <small>{L("Tap a date to see that image.", "اضغط على تاريخ لترى صورته.")}</small>
    </div>
  );
}

/** What the satellite sees: the same image in natural colour and in the index, with a line to drag between them. */
export function IndexSwipe({ field, ix, at, contrast }: { field: FieldT; ix: FieldIndex; at: string | null; contrast: boolean }) {
  const { obs, list } = useFieldObs(field, ix);
  const cur = shownObs(obs.data, list, ix, at);
  const [cut, setCut] = useState(50);
  if (!cur?.scene_id) return null;
  const tiles = [`${API_BASE}/api/v1/fields/${field.id}/scene-tiles/${encodeURIComponent(cur.scene_id)}/truecolor/{z}/{x}/{y}.png`];
  return (
    <div className="bk-swipe-wrap">
      <b>{L("What the satellite sees", "ما يراه القمر الصناعي")}</b>
      <div className="bk-swipe" dir="ltr">
        <div className="bk-swipe-layer"><FieldScenePreview field={field} label={L("Natural colour", "ألوان طبيعية")} overlayUrl={null} corners={null} tiles={tiles} /></div>
        <div className="bk-swipe-layer" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}><FieldIndexPreview field={field} ix={ix} contrast={contrast} at={cur.date} label={INDEX_INFO[ix].label} /></div>
        <span className="bk-swipe-line" style={{ left: `${cut}%` }} aria-hidden><i>⇆</i></span>
        <input type="range" min={0} max={100} value={cut} onChange={(e) => setCut(Number(e.target.value))} aria-label={L("Move between natural colour and the index", "تنقّل بين الألوان الطبيعية والمؤشر")} />
      </div>
      <small>{L(`Left: the field as your eye would see it on ${date(cur.date)}. Right: the same image in ${INDEX_INFO[ix].label}. The index sees differences the eye cannot.`,
        `يسار الخط: الحقل كما تراه عينك في ${date(cur.date)}. يمينه: الصورة نفسها بمؤشر ${INDEX_INFO[ix].label}. المؤشر يرى فروقاً لا تراها العين.`)}</small>
    </div>
  );
}
