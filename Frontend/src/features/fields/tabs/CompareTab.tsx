import { CalendarDays, ChevronDown, Columns2, Link2, Lock, Unlink2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Empty, Spinner, useToast } from "@/design-system/components";
import { fmtDay } from "@/design-system/DatePicker";
import { IndexScale } from "@/gis/IndexScale";
import { MapSwipe, type SwipeMode, type SwipeSide } from "@/gis/MapSwipe";
import { grid, type Grid } from "@/gis/ValueProbe";
import type { Corners, FieldT, Scene } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { liveTiles, resolveLive, useLiveConfig } from "@/lib/live";
import { INDEX_GROUPS, INDEX_INFO, classOf, featureOf, indexFamily, indexRampCss, type FieldIndex } from "../indices";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const CLOUDY = 30;

/** Change between the two dates (newer − older), diverging around "no change": brown lower, teal higher. Steps are
 *  shares of the index's display range, so they mean the same for every index. */
const DIFF_COLORS = ["#8C510A", "#D8B365", "#F6E8C3", "#E9ECE9", "#C7EAE5", "#5AB4AC", "#01665E"];
const DIFF_NAMES: [string, string][] = [["Much lower", "أقل بكثير"], ["Lower", "أقل"], ["Slightly lower", "أقل قليلاً"], ["No change", "بدون تغيير"],
  ["Slightly higher", "أعلى قليلاً"], ["Higher", "أعلى"], ["Much higher", "أعلى بكثير"]];
const DIFF_STEPS = [-0.2, -0.1, -0.04, 0.04, 0.1, 0.2];

type SideKey = "l" | "r";
type Pick = { ix: FieldIndex; scene: string };
type Stats = { mean: number; grid: Grid } | null;

function meanOf(g: Grid): number | null {
  let s = 0, n = 0;
  for (let i = 0; i < g.values.length; i++) { const v = g.values[i]; if (v !== g.nodata) { s += v; n++; } }
  return n ? (s / n) * g.scale : null;
}

/** lon/lat corners (NW NE SE SW) of a values grid, from its lon/lat → pixel affine. */
function gridCorners(g: Grid): Corners {
  const [a, b, c, d, e, f] = g.to_px, det = a * e - b * d;
  const at = (col: number, row: number): [number, number] => [(e * (col - c) - b * (row - f)) / det, (-d * (col - c) + a * (row - f)) / det];
  return [at(0, 0), at(g.w, 0), at(g.w, g.h), at(0, g.h)] as Corners;
}

/** The difference map drawn in the browser from the two value grids (same satellite grid only). */
function diffImage(ix: FieldIndex, newer: Grid, older: Grid): { url: string; corners: Corners; up: number; down: number } | null {
  if (newer.w !== older.w || newer.h !== older.h) return null;
  const [lo, hi] = INDEX_INFO[ix].range.map(Number), span = Math.abs(hi - lo);
  const steps = DIFF_STEPS.map((s) => s * span);
  const rgb = DIFF_COLORS.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  const cv = document.createElement("canvas");
  cv.width = newer.w; cv.height = newer.h;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(newer.w, newer.h);
  let up = 0, down = 0, n = 0;
  for (let i = 0; i < newer.values.length; i++) {
    const a = newer.values[i], b = older.values[i];
    if (a === newer.nodata || b === older.nodata) continue;
    const dv = (a - b) * newer.scale;
    let k = 0;
    for (const t of steps) if (dv >= t) k++;
    n++; if (k >= 4) up++; if (k <= 2) down++;
    img.data.set([...rgb[k], 255], i * 4);
  }
  if (!n) return null;
  ctx.putImageData(img, 0, 0);
  return { url: cv.toDataURL("image/png"), corners: gridCorners(newer), up: (up / n) * 100, down: (down / n) * 100 };
}

/** A menu under its trigger: opens upwards when there is no room below, a bottom sheet on phones; Esc / outside click close it. */
function Menu({ open, setOpen, trigger, label, children }: { open: boolean; setOpen: (o: boolean) => void; trigger: ReactNode; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open, setOpen]);
  useLayoutEffect(() => {
    if (!open || !ref.current || !pop.current) return;
    const r = ref.current.getBoundingClientRect();
    setUp(r.bottom + pop.current.offsetHeight + 12 > window.innerHeight && r.top > pop.current.offsetHeight + 12);
  }, [open]);
  return (
    <div className="cmp-menu" ref={ref}>
      {trigger}
      {open && <div ref={pop} className={`cmp-pop${up ? " cmp-pop--up" : ""}`} role="menu" aria-label={label}>{children}</div>}
    </div>
  );
}

function SideControls({ side, pick, scenes, stats, menu, setMenu, onIndex, onScene }: {
  side: SideKey; pick: Pick; scenes: Scene[]; stats: Stats; menu: string; setMenu: (m: string) => void;
  onIndex: (ix: FieldIndex) => void; onScene: (id: string) => void;
}) {
  const { has } = useAuth();
  const toast = useToast();
  const scene = scenes.find((s) => s.id === pick.scene);
  const cls = stats ? classOf(pick.ix, stats.mean) : null;
  const ixKey = `${side}-ix`, dKey = `${side}-d`;
  const toggle = (k: string) => setMenu(menu === k ? "" : k);
  return (
    <div className="cmp-side">
      <span className="cmp-side-tag">{side === "r" ? L("Right side", "الجانب الأيمن") : L("Left side", "الجانب الأيسر")}</span>
      <div className="cmp-side-row">
        <Menu open={menu === ixKey} setOpen={(o) => setMenu(o ? ixKey : "")} label={L("Index", "المؤشر")}
          trigger={
            <button type="button" className="cmp-pill" aria-haspopup="menu" aria-expanded={menu === ixKey} onClick={() => toggle(ixKey)}>
              <span className="cmp-swatch" style={{ background: indexRampCss(pick.ix, false, currentLang() === "ar" ? "to left" : "90deg") }} aria-hidden />
              <b className="num" data-no-i18n>{INDEX_INFO[pick.ix].label}</b>
              <ChevronDown size={14} aria-hidden />
            </button>
          }>
          {INDEX_GROUPS.map((g) => (
            <div key={g.id} className="cmp-group">
              <span className="cmp-group-name">{g.label}</span>
              <div className="cmp-ix-grid">
                {g.indices.map((k) => {
                  const lock = !has(featureOf(k));
                  return (
                    <button key={k} type="button" role="menuitemradio" aria-checked={k === pick.ix} className={k === pick.ix ? "on" : ""} title={INDEX_INFO[k].desc}
                      onClick={() => {
                        if (lock) { toast(L(`${INDEX_INFO[k].label} is included in the Basic plan and above`, `${INDEX_INFO[k].label} متاح في الباقة الأساسية وما فوق`)); return; }
                        onIndex(k); setMenu("");
                      }}>
                      <span className="cmp-swatch cmp-swatch--sm" style={{ background: indexRampCss(k, false, currentLang() === "ar" ? "to left" : "90deg") }} aria-hidden />
                      <span className="num" data-no-i18n>{INDEX_INFO[k].label}</span>
                      {lock && <Lock size={12} aria-hidden />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </Menu>
        <Menu open={menu === dKey} setOpen={(o) => setMenu(o ? dKey : "")} label={L("Date", "التاريخ")}
          trigger={
            <button type="button" className="cmp-pill" aria-haspopup="menu" aria-expanded={menu === dKey} onClick={() => toggle(dKey)}>
              <CalendarDays size={15} aria-hidden />
              <span className="num" data-no-i18n>{scene ? fmtDay(scene.date) : "—"}</span>
              {scene && scene.id === scenes[0]?.id && <span className="cmp-latest">{L("Latest", "الأحدث")}</span>}
              <ChevronDown size={14} aria-hidden />
            </button>
          }>
          <div className="cmp-dates">
            {scenes.map((s, i) => {
              const cloud = s.cloud_cover == null ? null : Math.round(s.cloud_cover);
              return (
                <button key={s.id} type="button" role="menuitemradio" aria-checked={s.id === pick.scene} className={s.id === pick.scene ? "on" : ""}
                  onClick={() => { onScene(s.id); setMenu(""); }}>
                  <i className={`cmp-dot${cloud != null && cloud > CLOUDY ? " cmp-dot--cloudy" : ""}`} aria-hidden />
                  <span className="num" data-no-i18n>{fmtDay(s.date)}</span>
                  {i === 0 && <span className="cmp-latest">{L("Latest", "الأحدث")}</span>}
                  {cloud != null && <small className="num" data-no-i18n>{L(`${cloud}% cloud`, `${cloud}% غيوم`)}</small>}
                </button>
              );
            })}
          </div>
          <span className="cmp-dates-note">{L("Hollow dot: cloudy image", "نقطة مفرغة: صورة غائمة")}</span>
        </Menu>
        <span className="cmp-stat">
          {stats ? (
            <>
              {cls && <i style={{ background: cls.color }} aria-hidden />}
              <b className="num" data-no-i18n>{stats.mean.toFixed(2)}</b>
              {cls && <span>{L(cls.en, cls.ar)}</span>}
            </>
          ) : <span className="cmp-stat-wait" aria-hidden />}
        </span>
      </div>
    </div>
  );
}

/** Two dates — and two indices if wanted — of one field on the live index layers: swipe, side by side, or the change. */
export function CompareTab({ field }: { field: FieldT }) {
  const cfg = useLiveConfig();
  const range = useMemo(() => { const end = new Date(); return [ymd(new Date(end.getTime() - 400 * 864e5)), ymd(end)]; }, []);
  const res = useApi<Scene[]>(`/fields/${field.id}/scenes?start=${range[0]}&end=${range[1]}&max_cloud=60`, [field.id]);
  const scenes = useMemo(() => {
    const seen = new Set<string>();
    return [...(res.data ?? [])].sort((a, b) => b.date.localeCompare(a.date) || (a.cloud_cover ?? 100) - (b.cloud_cover ?? 100))
      .filter((s) => (seen.has(s.date) ? false : (seen.add(s.date), true))); // one image per day: the clearest
  }, [res.data]);

  const [picks, setPicks] = useState<Record<SideKey, Pick> | null>(null);
  const [linked, setLinked] = useState(true);
  const [mode, setMode] = useState<"swipe" | "side" | "diff">("swipe");
  const [menu, setMenu] = useState("");
  useEffect(() => {
    if (picks || !scenes.length) return;
    const clear = scenes.filter((s) => (s.cloud_cover ?? 0) <= 20);
    const r = clear[0] ?? scenes[0];
    const t = Date.parse(r.date) - 25 * 864e5;
    const l = clear.find((s) => Date.parse(s.date) <= t) ?? scenes.find((s) => Date.parse(s.date) <= t) ?? scenes[Math.min(1, scenes.length - 1)];
    setPicks({ l: { ix: "ndvi", scene: l.id }, r: { ix: "ndvi", scene: r.id } });
  }, [scenes, picks]);

  const sceneOf = (id: string | undefined) => scenes.find((s) => s.id === id);
  const layer = useLayer(cfg, field, picks?.l, sceneOf(picks?.l.scene));
  const layerR = useLayer(cfg, field, picks?.r, sceneOf(picks?.r.scene));
  const statsL = useStats(field.id, picks?.l);
  const statsR = useStats(field.id, picks?.r);

  const same = !!picks && picks.l.ix === picks.r.ix;
  const shown: "swipe" | "side" | "diff" = mode === "diff" && !same ? "swipe" : mode;
  const diff = useMemo(() => {
    if (shown !== "diff" || !picks || !statsL || !statsR) return null;
    const dl = sceneOf(picks.l.scene)?.date ?? "", dr = sceneOf(picks.r.scene)?.date ?? "";
    const rNewer = dr >= dl;
    const d = diffImage(picks.r.ix, rNewer ? statsR.grid : statsL.grid, rNewer ? statsL.grid : statsR.grid);
    return d ? { ...d, newer: rNewer ? dr : dl, older: rNewer ? dl : dr } : { failed: true as const };
  }, [shown, picks, statsL, statsR]); // eslint-disable-line react-hooks/exhaustive-deps

  if (res.loading || !cfg || (scenes.length && !picks)) return <Spinner />;
  if (!scenes.length || !picks) return <Empty icon={<Columns2 size={28} />} title="No satellite images yet" text="No Sentinel-2 images of this field in the last year with less than 60 % cloud." />;

  const setSide = (k: SideKey, p: Partial<Pick>) => setPicks((cur) => {
    if (!cur) return cur;
    const next = { ...cur, [k]: { ...cur[k], ...p } };
    if (p.ix && linked) { next.l = { ...next.l, ix: p.ix }; next.r = { ...next.r, ix: p.ix }; }
    return next;
  });
  const toggleLink = () => {
    if (linked) setLinked(false);
    else { setLinked(true); setPicks((cur) => (cur ? { ...cur, l: { ...cur.l, ix: cur.r.ix } } : cur)); }
  };

  const ar = currentLang() === "ar";
  const label = (p: Pick, st: Stats): ReactNode => {
    const s = sceneOf(p.scene), cls = st ? classOf(p.ix, st.mean) : null;
    return (
      <span dir={ar ? "rtl" : "ltr"}>
        <b data-no-i18n>{INDEX_INFO[p.ix].label} · {s ? fmtDay(s.date) : "—"}</b>
        {st && <small data-no-i18n>{L("mean", "متوسط")} {st.mean.toFixed(2)}{cls ? ` · ${L(cls.en, cls.ar)}` : ""}</small>}
      </span>
    );
  };
  const legend = (p: Pick): ReactNode => {
    const fam = indexFamily(p.ix);
    return <span className="cmp-legend" dir={ar ? "rtl" : "ltr"}><span data-no-i18n>{L(fam.en, fam.ar)}</span><IndexScale ix={p.ix} /></span>;
  };
  const sideOf = (p: Pick, t: Layer, st: Stats): SwipeSide => ({ tiles: t ?? undefined, label: label(p, st), legend: legend(p) });

  let left: SwipeSide = sideOf(picks.l, layer, statsL), right: SwipeSide = sideOf(picks.r, layerR, statsR);
  let swipeMode: SwipeMode = shown === "side" ? "side" : "swipe";
  if (shown === "diff") {
    swipeMode = "single";
    right = null;
    const ok = diff && !("failed" in diff);
    left = {
      image: ok ? { url: diff.url, corners: diff.corners } : undefined,
      label: (
        <span dir={ar ? "rtl" : "ltr"}>
          <b data-no-i18n>{L(`Change in ${INDEX_INFO[picks.r.ix].label}`, `التغيّر في ${INDEX_INFO[picks.r.ix].label}`)}{ok ? ` · ${fmtDay(diff.newer)} − ${fmtDay(diff.older)}` : ""}</b>
          <small data-no-i18n>{ok ? L(`Higher on ${Math.round(diff.up)}% of the field · lower on ${Math.round(diff.down)}%`, `أعلى في ${Math.round(diff.up)}% من الحقل · أقل في ${Math.round(diff.down)}%`)
            : diff ? L("The two images are on different satellite grids: pick another date", "الصورتان على شبكتين مختلفتين للقمر الصناعي: اختر تاريخاً آخر")
            : L("Reading both dates…", "جارٍ قراءة التاريخين…")}</small>
        </span>
      ),
      legend: (
        <span className="cmp-legend cmp-legend--row" dir={ar ? "rtl" : "ltr"}>
          <span>{L("Lower", "أقل")}</span>
          <span className="cmp-diff-scale">{DIFF_COLORS.map((c, i) => <i key={c} style={{ background: c }} title={L(...DIFF_NAMES[i])} />)}</span>
          <span>{L("Higher", "أعلى")}</span>
        </span>
      ),
    };
  }

  const sideR = <SideControls key="r" side="r" pick={picks.r} scenes={scenes} stats={statsR} menu={menu} setMenu={setMenu}
    onIndex={(ix) => setSide("r", { ix })} onScene={(scene) => setSide("r", { scene })} />;
  const sideL = <SideControls key="l" side="l" pick={picks.l} scenes={scenes} stats={statsL} menu={menu} setMenu={setMenu}
    onIndex={(ix) => setSide("l", { ix })} onScene={(scene) => setSide("l", { scene })} />;
  const linkLabel = linked ? L("Same index on both sides · click to compare two indices", "نفس المؤشر في الجانبين · اضغط لمقارنة مؤشرين مختلفين")
    : L("Two indices · click to use one index on both sides", "مؤشران مختلفان · اضغط لتوحيد المؤشر");
  const link = (
    <button key="link" type="button" className={`cmp-link${linked ? " on" : ""}`} aria-pressed={linked} aria-label={linkLabel} title={linkLabel} onClick={toggleLink}>
      {linked ? <Link2 size={18} aria-hidden /> : <Unlink2 size={18} aria-hidden />}
    </button>
  );
  const MODES: { id: "swipe" | "side" | "diff"; en: string; ar: string }[] = [{ id: "swipe", en: "Swipe", ar: "تمرير" }, { id: "side", en: "Side by side", ar: "جنباً إلى جنب" }, { id: "diff", en: "Change", ar: "الفرق" }];
  return (
    <div className="cmp">
      <div className="cmp-head">
        <div className="cmp-modes" role="group" aria-label={L("View", "طريقة العرض")}>
          {MODES.map((m) => {
            const off = m.id === "diff" && !same;
            return (
              <button key={m.id} type="button" aria-pressed={shown === m.id} disabled={off} onClick={() => setMode(m.id)}
                title={off ? L("Available when both sides use the same index", "متاح عندما يكون المؤشر نفسه في الجانبين") : undefined}>
                {L(m.en, m.ar)}
              </button>
            );
          })}
        </div>
      </div>
      {/* the side shown on the right of the map comes first in Arabic (the grid mirrors) */}
      <div className="cmp-bar">{ar ? [sideR, link, sideL] : [sideL, link, sideR]}</div>
      <div className="cmp-map"><MapSwipe left={left} right={right} bbox={field.bbox} outline={field.geometry} mode={swipeMode} /></div>
      {!same && <p className="subtle cmp-note">{L("Two different indices: each side has its own colour key. “Change” needs the same index on both sides.", "مؤشران مختلفان: لكل جانب مفتاح ألوانه. «الفرق» يحتاج المؤشر نفسه في الجانبين.")}</p>}
    </div>
  );
}

type Layer = { tiles: string[]; tileSize: number; bounds: [number, number, number, number] } | null;

/** The live index tiles of one side (the same tiles the main map streams), clipped to the field. */
function useLayer(cfg: ReturnType<typeof useLiveConfig>, field: FieldT, pick: Pick | undefined, scene: Scene | undefined): Layer {
  const [layer, setLayer] = useState<Layer>(null);
  useEffect(() => {
    if (!cfg || !pick || !scene) return;
    let live = true;
    const t = liveTiles(cfg, field, scene.id, scene.date, pick.ix);
    void resolveLive(t).then((tiles) => { if (live) setLayer({ tiles, tileSize: t.tileSize, bounds: t.bounds }); });
    return () => { live = false; };
  }, [cfg, field, pick?.ix, scene?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return layer;
}

/** The side's index values over the field (cached per field / date / index): its mean, and the grid for the change map. */
function useStats(fieldId: string, pick: Pick | undefined): Stats {
  const [st, setSt] = useState<Stats>(null);
  useEffect(() => {
    if (!pick) return;
    let live = true;
    setSt(null);
    void grid(fieldId, pick.scene, pick.ix).then((g) => {
      if (!live || !g) return;
      const mean = meanOf(g);
      setSt(mean == null ? null : { mean, grid: g });
    });
    return () => { live = false; };
  }, [fieldId, pick?.ix, pick?.scene]); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}
